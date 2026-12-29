"""
ScheduleApp — Engine de Geração de Grade Horária (Google OR-Tools CP-SAT)
Lê snapshot JSON (100% UUIDs) via stdin e retorna solução ou diagnóstico UNSAT via stdout.

Regras de Ouro (Restrições Duras):
1. Carga horária semanal exata de cada matéria da turma.
2. Sem choque de aula na mesma turma.
3. Nunca mais de 2 aulas seguidas da mesma matéria no mesmo dia.
4. Respeitar 100% dos compromissos dos professores.
5. Respeitar 100% das alocações já existentes em outras turmas (professor nunca em 2 lugares).
6. Consistência docente: cada matéria da turma é atribuída a 1 professor habilitado.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from ortools.sat.python import cp_model


def precheck(payload: dict) -> list[dict]:
    diagnostics: list[dict] = []
    slots = payload["slots"]
    subjects = payload["subjects"]
    blocked_list = payload.get("blockedTeacherSlots", [])

    total_slots = len(slots)
    total_required = sum(s["weeklyLessons"] for s in subjects)

    if total_slots == 0:
        diagnostics.append({
            "code": "NO_SLOTS_IN_GRID",
            "entityType": "CLASS_GROUP",
            "message": "A turma não possui horários de aula válidos dentro da configuração de início, término, duração e intervalos.",
        })
        return diagnostics

    if not subjects:
        diagnostics.append({
            "code": "NO_SUBJECTS_LINKED",
            "entityType": "CLASS_GROUP",
            "message": "A turma não possui nenhuma matéria vinculada. Vincule matérias na tela Turmas antes de gerar a grade.",
        })
        return diagnostics

    if total_required > total_slots:
        diagnostics.append({
            "code": "CLASS_CAPACITY_EXCEEDED",
            "entityType": "CLASS_GROUP",
            "message": f"A soma das matérias exige {total_required} aulas semanais, mas a grade da turma comporta apenas {total_slots} horários.",
        })

    # Mapa de bloqueios por professor -> set de (day, periodIndex)
    blocked_by_teacher: dict[str, dict[tuple[int, int], list[str]]] = defaultdict(lambda: defaultdict(list))
    for b in blocked_list:
        blocked_by_teacher[b["teacherId"]][(b["day"], b["periodIndex"])].append(b["reason"])

    all_slot_keys = [(sl["day"], sl["periodIndex"]) for sl in slots]
    slots_by_day: dict[int, list[int]] = defaultdict(list)
    for sl in slots:
        slots_by_day[sl["day"]].append(sl["periodIndex"])
    for d in slots_by_day:
        slots_by_day[d].sort()

    for sub in subjects:
        candidates = sub.get("candidateTeachers", [])
        if not candidates:
            diagnostics.append({
                "code": "SUBJECT_WITHOUT_TEACHER",
                "entityType": "SUBJECT",
                "entityId": sub["subjectId"],
                "message": f"A matéria {sub['subjectName']} ({sub['subjectCode']}) não possui nenhum professor ativo vinculado.",
            })
            continue

        # Verifica se ao menos 1 professor candidato tem capacidade (considerando regra de <= 2 seguidas)
        teacher_details = []
        any_viable = False
        for t in candidates:
            tid = t["teacherId"]
            t_blocked = blocked_by_teacher.get(tid, {})
            # Calcula máximo de aulas alocáveis respeitando <= 2 consecutivas por dia
            max_allocatable = 0
            for day, periods in slots_by_day.items():
                free_run = 0
                day_cap = 0
                for p in periods:
                    if (day, p) not in t_blocked:
                        free_run += 1
                    else:
                        day_cap += _max_in_run(free_run)
                        free_run = 0
                day_cap += _max_in_run(free_run)
                max_allocatable += day_cap

            free_count = sum(1 for k in all_slot_keys if k not in t_blocked)
            if max_allocatable >= sub["weeklyLessons"]:
                any_viable = True
                break
            teacher_details.append(f"{t['teacherName']} ({free_count} livres)")

        if not any_viable:
            diagnostics.append({
                "code": "TEACHER_INSUFFICIENT_AVAILABILITY",
                "entityType": "SUBJECT",
                "entityId": sub["subjectId"],
                "message": (
                    f"Impossível alocar {sub['subjectName']} ({sub['weeklyLessons']} aulas/sem): "
                    f"nenhum professor vinculado tem horários suficientes livres ({', '.join(teacher_details)})."
                ),
            })

    return diagnostics


def _max_in_run(run_len: int) -> int:
    # Em uma sequência contínua de `run_len` horários livres, sem nunca ter 3 seguidas:
    # blocos de 3 permitem no máximo 2 -> floor(2 * run_len / 3) + (1 se mod==1? não: 1->1, 2->2, 3->2, 4->3, 5->4, 6->4)
    return (run_len // 3) * 2 + (run_len % 3)


def build_model(payload: dict, diagnostic_mode: bool = False):
    model = cp_model.CpModel()
    slots = payload["slots"]
    subjects = payload["subjects"]
    blocked_list = payload.get("blockedTeacherSlots", [])

    num_slots = len(slots)
    num_subjects = len(subjects)

    slot_index_by_key = {(sl["day"], sl["periodIndex"]): idx for idx, sl in enumerate(slots)}
    slots_by_day: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for idx, sl in enumerate(slots):
        slots_by_day[sl["day"]].append((sl["periodIndex"], idx))
    for d in slots_by_day:
        slots_by_day[d].sort()

    blocked_by_teacher: dict[str, set[int]] = defaultdict(set)
    for b in blocked_list:
        s_idx = slot_index_by_key.get((b["day"], b["periodIndex"]))
        if s_idx is not None:
            blocked_by_teacher[b["teacherId"]].add(s_idx)

    assumptions = []
    assumption_meta: dict[int, dict] = {}

    def add_assumption(name: str, diag: dict):
        if not diagnostic_mode:
            return None
        lit = model.NewBoolVar(f"asm_{name}")
        assumptions.append(lit)
        assumption_meta[lit.Index()] = diag
        return lit

    # Variáveis:
    # x[s, k] = 1 se matéria `s` ocorre no slot `k`
    x: dict[tuple[int, int], cp_model.IntVar] = {}
    # teach[s, t_i] = 1 se matéria `s` é ministrada pelo candidato `t_i`
    teach: dict[tuple[int, int], cp_model.IntVar] = {}

    for s_idx, sub in enumerate(subjects):
        for k in range(num_slots):
            x[s_idx, k] = model.NewBoolVar(f"x_{s_idx}_{k}")
        for t_i, _ in enumerate(sub["candidateTeachers"]):
            teach[s_idx, t_i] = model.NewBoolVar(f"t_{s_idx}_{t_i}")

    # H1: Exatamente 1 professor habilitado por matéria na turma
    for s_idx, sub in enumerate(subjects):
        model.Add(sum(teach[s_idx, t_i] for t_i in range(len(sub["candidateTeachers"]))) == 1)

    # H2: Carga horária semanal exata por matéria
    for s_idx, sub in enumerate(subjects):
        asm = add_assumption(
            f"sub_{s_idx}",
            {
                "code": "UNSAT_SUBJECT_CONFLICT",
                "entityType": "SUBJECT",
                "entityId": sub["subjectId"],
                "message": (
                    f"Conflito envolvendo {sub['subjectName']} ({sub['weeklyLessons']} aulas/sem): "
                    f"os horários livres dos professores colidem com as demais matérias da turma."
                ),
            },
        )
        ct = model.Add(sum(x[s_idx, k] for k in range(num_slots)) == sub["weeklyLessons"])
        if asm is not None:
            ct.OnlyEnforceIf(asm)

        # H3: Respeitar compromissos e horários de outras turmas do professor escolhido
        for t_i, cand in enumerate(sub["candidateTeachers"]):
            tid = cand["teacherId"]
            for k in blocked_by_teacher.get(tid, set()):
                if asm is not None:
                    model.Add(x[s_idx, k] == 0).OnlyEnforceIf([teach[s_idx, t_i], asm])
                else:
                    model.Add(x[s_idx, k] == 0).OnlyEnforceIf(teach[s_idx, t_i])

        # H4 (REGRA DE OURO): Nunca mais de 2 aulas seguidas da mesma matéria no mesmo dia
        for day, day_slots in slots_by_day.items():
            for pos in range(len(day_slots) - 2):
                p0, k0 = day_slots[pos]
                p1, k1 = day_slots[pos + 1]
                p2, k2 = day_slots[pos + 2]
                if p1 == p0 + 1 and p2 == p1 + 1:
                    ct_consec = model.Add(x[s_idx, k0] + x[s_idx, k1] + x[s_idx, k2] <= 2)
                    if asm is not None:
                        ct_consec.OnlyEnforceIf(asm)

    # H5: No máximo 1 aula por horário na turma
    slot_busy = []
    for k in range(num_slots):
        busy = model.NewBoolVar(f"busy_{k}")
        model.Add(sum(x[s_idx, k] for s_idx in range(num_subjects)) == busy)
        slot_busy.append(busy)

    if not diagnostic_mode:
        penalties = []

        # S1: Evitar buracos no meio do turno da turma (empurrar eventuais aulas vagas para o fim do dia)
        for day, day_slots in slots_by_day.items():
            for pos in range(len(day_slots) - 1):
                _, k_curr = day_slots[pos]
                _, k_next = day_slots[pos + 1]
                hole = model.NewBoolVar(f"hole_{day}_{pos}")
                # hole = 1 se slot atual livre (0) e próximo ocupado (1)
                model.Add(hole >= slot_busy[k_next] - slot_busy[k_curr])
                penalties.append(160 * hole)

        # S2: Aulas geminadas (seguidas) e menor quantidade de dias por disciplina/professor
        # - Para matérias com >=2 aulas: agrupar em blocos de 2 aulas seguidas por dia
        #   (ex.: 2 -> 2 no mesmo dia; 4 -> 2 em um dia + 2 em outro; 5 -> 2 + 2 + 1)
        # - Penalizar fortemente >2 aulas da mesma matéria no mesmo dia (mesmo separadas)
        # - Contar inícios de bloco contínuo (run_start): 2 aulas seguidas = 1 bloco (110);
        #   2 aulas separadas no mesmo dia ou em dias distintos = 2 blocos (220).
        for s_idx, sub in enumerate(subjects):
            sub_run_starts = []
            for day, day_slots in slots_by_day.items():
                day_sum = sum(x[s_idx, k] for _, k in day_slots)

                # Penalidade forte se >2 aulas da mesma matéria no mesmo dia (ex.: 1ª, 2ª e 5ª)
                over2 = model.NewIntVar(0, len(day_slots), f"over2_{s_idx}_{day}")
                model.Add(over2 >= day_sum - 2)
                penalties.append(180 * over2)

                # Cada início de bloco contínuo (run) custa 110:
                # minimiza tanto o nº de dias distintos quanto janelas da mesma matéria no dia
                for pos, (p_curr, k_curr) in enumerate(day_slots):
                    run_start = model.NewBoolVar(f"run_{s_idx}_{day}_{pos}")
                    if pos == 0 or day_slots[pos - 1][0] != p_curr - 1:
                        model.Add(run_start >= x[s_idx, k_curr])
                    else:
                        _, k_prev = day_slots[pos - 1]
                        model.Add(run_start >= x[s_idx, k_curr] - x[s_idx, k_prev])
                    sub_run_starts.append(run_start)
                    penalties.append(110 * run_start)

                # Preferência leve por manter o par geminado sem atravessar o intervalo/recreio
                # (mas ainda muito melhor atravessar o intervalo [110+18=128] do que ir 2 dias [220])
                for pos in range(len(day_slots) - 1):
                    _, k0 = day_slots[pos]
                    _, k1 = day_slots[pos + 1]
                    if slots[k0].get("hasBreakAfter"):
                        cross_brk = model.NewBoolVar(f"xbrk_{s_idx}_{day}_{pos}")
                        model.Add(cross_brk >= x[s_idx, k0] + x[s_idx, k1] - 1)
                        penalties.append(18 * cross_brk)

            # Corte redundante válido (como cada bloco contínuo tem <= 2 aulas, há no mínimo ceil(W/2) blocos)
            # Acelera drasticamente a prova de otimalidade no CP-SAT!
            if sub_run_starts:
                model.Add(sum(sub_run_starts) >= (sub["weeklyLessons"] + 1) // 2)

        # S3: Quando o mesmo professor leciona múltiplas matérias na turma, reduzir dias de deslocamento
        teacher_subject_refs: dict[str, list[tuple[int, int]]] = defaultdict(list)
        for s_idx, sub in enumerate(subjects):
            for t_i, cand in enumerate(sub["candidateTeachers"]):
                teacher_subject_refs[cand["teacherId"]].append((s_idx, t_i))

        for tid, refs in teacher_subject_refs.items():
            if len(refs) < 2:
                continue
            for day, day_slots in slots_by_day.items():
                t_day_active = model.NewBoolVar(f"tday_{tid[:8]}_{day}")
                for s_idx, t_i in refs:
                    for _, k in day_slots:
                        model.Add(t_day_active >= x[s_idx, k]).OnlyEnforceIf(teach[s_idx, t_i])
                penalties.append(40 * t_day_active)

        model.Minimize(sum(penalties))
    else:
        model.AddAssumptions(assumptions)

    return model, x, teach, assumption_meta


def solve(payload: dict) -> dict:
    pre_diags = precheck(payload)
    if pre_diags:
        return {
            "status": "INFEASIBLE",
            "solveTimeMs": 0,
            "entries": [],
            "diagnostics": pre_diags,
        }

    model, x, teach, _ = build_model(payload, diagnostic_mode=False)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = min(float(payload.get("timeLimitSeconds", 3.5)), 3.5)
    solver.parameters.num_search_workers = 4
    solver.parameters.relative_gap_limit = 0.02
    if payload.get("randomSeed") is not None:
        solver.parameters.random_seed = int(payload["randomSeed"]) & 0x7FFFFFFF

    status = solver.Solve(model)
    elapsed_ms = int(solver.WallTime() * 1000)

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        slots = payload["slots"]
        subjects = payload["subjects"]
        entries = []

        for s_idx, sub in enumerate(subjects):
            chosen_teacher = None
            for t_i, cand in enumerate(sub["candidateTeachers"]):
                if solver.Value(teach[s_idx, t_i]) == 1:
                    chosen_teacher = cand
                    break

            for k, sl in enumerate(slots):
                if solver.Value(x[s_idx, k]) == 1:
                    entries.append({
                        "dayOfWeek": sl["day"],
                        "periodIndex": sl["periodIndex"],
                        "startTime": sl["startTime"],
                        "endTime": sl["endTime"],
                        "hasBreakAfter": sl.get("hasBreakAfter", False),
                        "subjectId": sub["subjectId"],
                        "teacherUserId": chosen_teacher["teacherId"],
                    })

        entries.sort(key=lambda e: (e["dayOfWeek"], e["periodIndex"]))
        return {
            "status": "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE",
            "solveTimeMs": elapsed_ms,
            "entries": entries,
            "diagnostics": [],
        }

    if status == cp_model.INFEASIBLE:
        diag_model, _, _, meta = build_model(payload, diagnostic_mode=True)
        diag_solver = cp_model.CpSolver()
        diag_solver.parameters.max_time_in_seconds = 5.0
        diag_solver.parameters.num_search_workers = 1
        diag_status = diag_solver.Solve(diag_model)

        diagnostics = []
        if diag_status == cp_model.INFEASIBLE:
            for lit_idx in diag_solver.SufficientAssumptionsForInfeasibility():
                if lit_idx in meta:
                    diagnostics.append(meta[lit_idx])

        if not diagnostics:
            diagnostics.append({
                "code": "INFEASIBLE_COMBINATION",
                "entityType": "CLASS_GROUP",
                "message": "Não foi possível encontrar uma combinação de horários sem conflitos entre os compromissos dos professores, outras turmas e a regra de no máximo 2 aulas seguidas.",
            })

        return {
            "status": "INFEASIBLE",
            "solveTimeMs": elapsed_ms + int(diag_solver.WallTime() * 1000),
            "entries": [],
            "diagnostics": diagnostics,
        }

    return {
        "status": "FAILED",
        "solveTimeMs": elapsed_ms,
        "entries": [],
        "diagnostics": [{
            "code": "SOLVER_TIMEOUT",
            "entityType": "CLASS_GROUP",
            "message": f"O motor de otimização encerrou com status {solver.StatusName(status)} sem encontrar grade viável no tempo limite.",
        }],
    }


def main() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raw = sys.stdin.read()
    payload = json.loads(raw)
    result = solve(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
