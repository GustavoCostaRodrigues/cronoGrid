import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarRange,
  Clock,
  Coffee,
  Edit3,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  SegmentedControl,
  SkeletonBlock,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type {
  ClassDayScheduleInfo,
  ClassGroupDetail,
  ClassScheduleResponse,
  SubjectDetail,
  SubjectSummary,
  TeacherChangeRequest,
  TeacherCommitment,
  TeacherTimetableLesson,
} from '@/modules/identity/types/auth.types';
import {
  ChangeRequestDiff,
  formatDaysShort,
  getRequestTypeLabel,
  getRequestTypeShortTag,
} from '@/modules/scheduling/components/ChangeRequestDiff';
import {
  buildSubjectColorIndexMap,
  getSubjectPastelClass,
} from '@/modules/scheduling/utils/subjectPastelPalette';

interface TeacherProfilePageProps {
  token: string;
  currentUserId: string;
  subjects: SubjectSummary[];
}

type ProfileSectionTab = 'commitments' | 'requests';

type ShiftKey = 'MORNING' | 'AFTERNOON' | 'EVENING';

const SHIFT_META: Record<ShiftKey, { label: string; order: number }> = {
  MORNING: { label: 'Manhã', order: 0 },
  AFTERNOON: { label: 'Tarde', order: 1 },
  EVENING: { label: 'Noite', order: 2 },
};

const WEEKDAYS = [
  { value: 1, label: 'Seg', full: 'Segunda' },
  { value: 2, label: 'Ter', full: 'Terça' },
  { value: 3, label: 'Qua', full: 'Quarta' },
  { value: 4, label: 'Qui', full: 'Quinta' },
  { value: 5, label: 'Sex', full: 'Sexta' },
  { value: 6, label: 'Sáb', full: 'Sábado' },
];

function classifyShift(startTime: string): ShiftKey {
  const hour = Number(startTime.split(':')[0] ?? 0);
  if (hour < 12) return 'MORNING';
  if (hour < 18) return 'AFTERNOON';
  return 'EVENING';
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

type TeacherCalendarNode =
  | {
      kind: 'slot';
      key: string;
      shift: ShiftKey;
      startTime: string;
      endTime: string;
      lesson: TeacherTimetableLesson | null;
    }
  | {
      kind: 'break';
      key: string;
      label: string;
      startTime: string;
      endTime: string;
    }
  | {
      kind: 'shift';
      key: string;
      label: string;
    };

function buildDayInfoFromGroup(
  schedule: ClassScheduleResponse,
  group: ClassGroupDetail | undefined,
): Map<number, ClassDayScheduleInfo> {
  const map = new Map<number, ClassDayScheduleInfo>();
  if (schedule.daySchedules && schedule.daySchedules.length > 0) {
    for (const ds of schedule.daySchedules) {
      map.set(ds.dayOfWeek, ds);
    }
    return map;
  }
  if (group) {
    for (const day of schedule.schoolDays) {
      const ov = group.dayOverrides.find((o) => o.dayOfWeek === day);
      map.set(day, {
        dayOfWeek: day,
        startTime: ov ? ov.startTime : group.defaultStartTime,
        endTime: ov ? ov.endTime : group.defaultEndTime,
        lessonDurationMinutes: ov?.lessonDurationMinutes ?? group.lessonDurationMinutes,
        isExtraordinary: Boolean(ov),
        breaks: (ov?.breaks ?? group.breaks).map((b) => ({
          label: b.label || 'Intervalo',
          startTime: b.startTime,
          endTime: b.endTime,
        })),
      });
    }
  }
  return map;
}

export function TeacherProfilePage({
  token,
  currentUserId,
  subjects,
}: TeacherProfilePageProps) {
  const [sectionTab, setSectionTab] = useState<ProfileSectionTab>('commitments');
  const [lessons, setLessons] = useState<TeacherTimetableLesson[]>([]);
  const [participatingSchedules, setParticipatingSchedules] = useState<
    Array<{ schedule: ClassScheduleResponse; group?: ClassGroupDetail }>
  >([]);
  const [commitments, setCommitments] = useState<TeacherCommitment[]>([]);
  const [requests, setRequests] = useState<TeacherChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Modal: Novo compromisso
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDays, setNewDays] = useState<number[]>([1]);
  const [newStart, setNewStart] = useState('08:00');
  const [newEnd, setNewEnd] = useState('10:00');
  const [submitting, setSubmitting] = useState(false);

  // Modal: Solicitar alteração de compromisso
  const [editTarget, setEditTarget] = useState<TeacherCommitment | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDays, setEditDays] = useState<number[]>([]);
  const [editStart, setEditStart] = useState('08:00');
  const [editEnd, setEditEnd] = useState('10:00');
  const [editNotes, setEditNotes] = useState('');

  // Modal: Solicitar remoção de compromisso
  const [deleteTarget, setDeleteTarget] = useState<TeacherCommitment | null>(null);
  const [deleteNotes, setDeleteNotes] = useState('');

  // Modal: Solicitar alteração de matérias
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [allSubjects, setAllSubjects] = useState<SubjectDetail[]>([]);
  const [loadingAllSubjects, setLoadingAllSubjects] = useState(false);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);
  const [subjectNotes, setSubjectNotes] = useState('');

  const commAccordion = useAccordionState(false);
  const reqAccordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [groups, commList, reqList] = await Promise.all([
        authApi.listClassGroups(token),
        authApi.listCommitments(token),
        authApi.listChangeRequests(token),
      ]);

      const schedulesRaw = await Promise.all(
        groups.map(async (g) => {
          const schedule = await authApi.getClassSchedule(token, g.id).catch(() => null);
          return schedule ? { schedule, group: g } : null;
        }),
      );

      const collectedLessons: TeacherTimetableLesson[] = [];
      const activeClassSchedules: Array<{ schedule: ClassScheduleResponse; group?: ClassGroupDetail }> = [];

      for (const item of schedulesRaw) {
        if (!item) continue;
        const { schedule } = item;
        const myEntries = schedule.entries.filter((e) => e.teacherUserId === currentUserId);
        if (myEntries.length === 0) continue;

        activeClassSchedules.push(item);
        for (const e of myEntries) {
          collectedLessons.push({
            classGroupId: schedule.classGroupId,
            classGroupName: schedule.classGroupName,
            subjectId: e.subjectId,
            subjectName: e.subjectName,
            subjectCode: e.subjectCode,
            dayOfWeek: e.dayOfWeek,
            periodIndex: e.periodIndex,
            startTime: e.startTime,
            endTime: e.endTime,
          });
        }
      }

      collectedLessons.sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek ||
          a.startTime.localeCompare(b.startTime) ||
          a.classGroupName.localeCompare(b.classGroupName, 'pt-BR'),
      );

      setLessons(collectedLessons);
      setParticipatingSchedules(activeClassSchedules);
      setCommitments(commList);
      setRequests(reqList);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Erro ao carregar informações do seu perfil.',
      );
    } finally {
      setLoading(false);
    }
  }, [token, currentUserId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Calendário semanal unificado no mesmo padrão visual da tela Turmas,
  // somando todos os horários e intervalos das turmas em que o professor leciona
  // (exibindo apenas os turnos em que o professor possui aulas)
  const calendarModel = useMemo(() => {
    const activeShiftSet = new Set<ShiftKey>(lessons.map((l) => classifyShift(l.startTime)));
    const activeShifts = (['MORNING', 'AFTERNOON', 'EVENING'] as ShiftKey[])
      .filter((s) => activeShiftSet.has(s))
      .map((key) => ({ key, label: SHIFT_META[key].label }));

    const daySet = new Set<number>();
    for (const item of participatingSchedules) {
      for (const d of item.schedule.schoolDays) {
        daySet.add(d);
      }
    }
    const days = Array.from(daySet).sort((a, b) => a - b);

    // Mapeia aulas do professor por (dia, startTime-endTime)
    const lessonByDayWindow = new Map<string, TeacherTimetableLesson>();
    for (const l of lessons) {
      lessonByDayWindow.set(`${l.dayOfWeek}:${l.startTime}-${l.endTime}`, l);
    }

    const columns = days.map((day) => {
      // União de todos os slots das turmas do professor neste dia (apenas nos turnos ativos)
      const slotMap = new Map<string, { startTime: string; endTime: string; shift: ShiftKey }>();
      const breakMap = new Map<string, { label: string; startTime: string; endTime: string }>();

      for (const { schedule, group } of participatingSchedules) {
        const dayInfoMap = buildDayInfoFromGroup(schedule, group);
        const dayInfo = dayInfoMap.get(day);
        const daySlots = schedule.slots
          .filter((sl) => sl.dayOfWeek === day && activeShiftSet.has(classifyShift(sl.startTime)))
          .sort((a, b) => a.periodIndex - b.periodIndex);

        daySlots.forEach((sl, idx) => {
          const shift = classifyShift(sl.startTime);
          const wKey = `${sl.startTime}-${sl.endTime}`;
          if (!slotMap.has(wKey)) {
            slotMap.set(wKey, { startTime: sl.startTime, endTime: sl.endTime, shift });
          }

          if (sl.hasBreakAfter) {
            const nextSl = daySlots[idx + 1];
            const matchedBreak =
              sl.breakAfterStartTime && sl.breakAfterEndTime
                ? {
                    label: sl.breakAfterLabel || 'Intervalo',
                    startTime: sl.breakAfterStartTime,
                    endTime: sl.breakAfterEndTime,
                  }
                : dayInfo && nextSl
                  ? dayInfo.breaks.find(
                      (b) => b.startTime >= sl.endTime && b.endTime <= nextSl.startTime,
                    )
                  : null;

            const brkStart = matchedBreak?.startTime ?? sl.endTime;
            const brkEnd = matchedBreak?.endTime ?? nextSl?.startTime ?? '';
            const brkLabel = matchedBreak?.label || 'Intervalo';
            if (brkStart && brkEnd && activeShiftSet.has(classifyShift(brkStart))) {
              const bKey = `${brkStart}-${brkEnd}`;
              if (!breakMap.has(bKey)) {
                breakMap.set(bKey, { label: brkLabel, startTime: brkStart, endTime: brkEnd });
              }
            }
          }
        });
      }

      // Garante que qualquer aula do professor apareça mesmo se o slot divergir
      for (const l of lessons) {
        if (l.dayOfWeek !== day) continue;
        const wKey = `${l.startTime}-${l.endTime}`;
        if (!slotMap.has(wKey)) {
          slotMap.set(wKey, {
            startTime: l.startTime,
            endTime: l.endTime,
            shift: classifyShift(l.startTime),
          });
        }
      }

      const sortedSlots = Array.from(slotMap.values()).sort(
        (a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime),
      );
      const sortedBreaks = Array.from(breakMap.values()).sort((a, b) =>
        a.startTime.localeCompare(b.startTime),
      );

      // Monta timeline cronológica com faixas de turno (quando >1 turno) + slots + intervalos
      const nodes: TeacherCalendarNode[] = [];
      let lastShift: ShiftKey | null = null;
      const usedBreaks = new Set<string>();

      sortedSlots.forEach((sl, idx) => {
        if (activeShifts.length > 1 && sl.shift !== lastShift) {
          nodes.push({
            kind: 'shift',
            key: `shift-${day}-${sl.shift}`,
            label: SHIFT_META[sl.shift].label,
          });
        }
        lastShift = sl.shift;

        const wKey = `${sl.startTime}-${sl.endTime}`;
        const lesson = lessonByDayWindow.get(`${day}:${wKey}`) ?? null;
        nodes.push({
          kind: 'slot',
          key: `slot-${day}-${wKey}`,
          shift: sl.shift,
          startTime: sl.startTime,
          endTime: sl.endTime,
          lesson,
        });

        const nextSlot = sortedSlots[idx + 1];
        if (nextSlot && nextSlot.shift === sl.shift) {
          const brk = sortedBreaks.find(
            (b) =>
              !usedBreaks.has(`${b.startTime}-${b.endTime}`) &&
              b.startTime >= sl.endTime &&
              b.endTime <= nextSlot.startTime,
          );
          if (brk) {
            usedBreaks.add(`${brk.startTime}-${brk.endTime}`);
            nodes.push({
              kind: 'break',
              key: `brk-${day}-${brk.startTime}-${brk.endTime}`,
              label: brk.label,
              startTime: brk.startTime,
              endTime: brk.endTime,
            });
          }
        }
      });

      const dayStart = sortedSlots[0]?.startTime ?? '--:--';
      const dayEnd = sortedSlots[sortedSlots.length - 1]?.endTime ?? '--:--';
      const myCount = nodes.filter((n) => n.kind === 'slot' && n.lesson !== null).length;

      return { day, nodes, dayStart, dayEnd, myCount };
    });

    const uniqueClasses = participatingSchedules.length;
    return { days, activeShifts, columns, uniqueClasses };
  }, [lessons, participatingSchedules]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').length,
    [requests],
  );

  const subjectColorIndexMap = useMemo(
    () =>
      buildSubjectColorIndexMap([
        ...participatingSchedules.flatMap((item) =>
          item.schedule.subjects.map((sub) => ({
            subjectId: sub.subjectId,
            subjectName: sub.subjectName,
          })),
        ),
        ...subjects.map((sub) => ({ subjectId: sub.id, subjectName: sub.name })),
        ...lessons.map((l) => ({ subjectId: l.subjectId, subjectName: l.subjectName })),
      ]),
    [participatingSchedules, subjects, lessons],
  );

  function toggleDay(list: number[], setList: (next: number[]) => void, day: number) {
    if (list.includes(day)) {
      if (list.length === 1) return;
      setList(list.filter((d) => d !== day));
    } else {
      setList([...list, day].sort((a, b) => a - b));
    }
  }

  async function handleCreateCommitment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.createCommitment(token, {
        title: newTitle.trim(),
        daysOfWeek: newDays,
        startTime: newStart,
        endTime: newEnd,
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewDays([1]);
      setNewStart('08:00');
      setNewEnd('10:00');
      setSuccess('Compromisso cadastrado com sucesso. Ele será respeitado nas próximas gerações de grade.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar compromisso.');
    } finally {
      setSubmitting(false);
    }
  }

  function openEditRequestModal(comm: TeacherCommitment) {
    setEditTarget(comm);
    setEditTitle(comm.title);
    setEditDays([...comm.daysOfWeek]);
    setEditStart(comm.startTime);
    setEditEnd(comm.endTime);
    setEditNotes('');
    setError(null);
  }

  async function handleSubmitEditRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.requestCommitmentUpdate(token, editTarget.id, {
        title: editTitle.trim(),
        daysOfWeek: editDays,
        startTime: editStart,
        endTime: editEnd,
        teacherNotes: editNotes.trim() || null,
      });
      setEditTarget(null);
      setSuccess('Solicitação de alteração enviada para análise da direção/supervisão.');
      setSectionTab('requests');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar solicitação.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitDeleteRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!deleteTarget) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.requestCommitmentDelete(token, deleteTarget.id, deleteNotes.trim() || null);
      setDeleteTarget(null);
      setDeleteNotes('');
      setSuccess('Solicitação de remoção enviada para análise da direção/supervisão.');
      setSectionTab('requests');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar solicitação de remoção.');
    } finally {
      setSubmitting(false);
    }
  }

  async function openSubjectRequestModal() {
    setError(null);
    setSuccess(null);
    setSelectedSubjectIds(subjects.map((s) => s.id));
    setSubjectNotes('');
    setSubjectModalOpen(true);

    if (allSubjects.length === 0) {
      setLoadingAllSubjects(true);
      try {
        setAllSubjects(await authApi.listSubjects(token));
      } catch (err) {
        setError(
          err instanceof ApiClientError ? err.message : 'Erro ao carregar disciplinas da escola.',
        );
      } finally {
        setLoadingAllSubjects(false);
      }
    }
  }

  function toggleSubjectId(id: string) {
    setSelectedSubjectIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleSubmitSubjectsRequest(e: React.FormEvent) {
    e.preventDefault();
    if (selectedSubjectIds.length === 0) {
      setError('Selecione ao menos uma disciplina.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.requestSubjectsUpdate(token, selectedSubjectIds, subjectNotes.trim() || null);
      setSubjectModalOpen(false);
      setSuccess('Solicitação de alteração de matérias enviada para aprovação da gestão.');
      setSectionTab('requests');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar solicitação.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack">
      {/* Faixa superior unificada: Aulas | Compromissos | Minhas Matérias (com botão Solicitar troca) */}
      <section
        className="sched-command-strip teacher-summary-strip"
        aria-label="Resumo do perfil docente"
      >
        <div className="sched-command-cell">
          <span className="eyebrow">Aulas na semana</span>
          {loading ? (
            <SkeletonBlock width={72} height={24} />
          ) : (
            <>
              <strong className="sched-command-val mono">{lessons.length}</strong>
              <span className="sched-command-sub">
                Em <span className="mono">{calendarModel.uniqueClasses}</span> turma(s) ativa(s)
              </span>
            </>
          )}
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Compromissos</span>
          {loading ? (
            <SkeletonBlock width={64} height={24} />
          ) : (
            <>
              <strong className="sched-command-val mono">{commitments.length}</strong>
              <span className="sched-command-sub">
                <span className="mono">{pendingCount}</span> solicitação(ões) em análise
              </span>
            </>
          )}
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell teacher-subjects-cell">
          <div className="teacher-subjects-cell__head">
            <span className="eyebrow">Minhas matérias ({subjects.length})</span>
            <button
              type="button"
              className="teacher-inline-action"
              onClick={() => void openSubjectRequestModal()}
            >
              <Edit3 size={12} aria-hidden="true" />
              <span>Solicitar troca</span>
            </button>
          </div>

          {subjects.length === 0 ? (
            <span className="sched-command-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <BookOpen size={13} aria-hidden="true" />
              Nenhuma matéria vinculada
            </span>
          ) : (
            <div className="tag-list">
              {subjects.map((sub) => (
                <span key={sub.id} className="tag-chip" style={{ padding: '3px 8px' }}>
                  <strong className="mono" style={{ color: 'var(--primary-action)' }}>
                    {sub.code}
                  </strong>
                  <span>{sub.name}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {success && <Alert variant="success">{success}</Alert>}
      {error && !subjectModalOpen && <Alert variant="error">{error}</Alert>}

      {/* Calendário Semanal Único (mesmo formato visual da tela Turmas, somando todas as turmas do professor) */}
      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Agenda docente consolidada</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Minhas aulas na semana
            </h2>
            <p className="page-card__sub">
              Calendário semanal unificado com os horários e intervalos de todas as turmas em que
              você leciona (exibe apenas os turnos com aula).
            </p>
          </div>
          {calendarModel.activeShifts.length > 0 && (
            <div className="inline-actions">
              {calendarModel.activeShifts.map((sh) => (
                <StatusBadge key={sh.key} variant="neutral">
                  {sh.label}
                </StatusBadge>
              ))}
            </div>
          )}
        </div>

        {loading ? (
          <div style={{ padding: 18 }}>
            <div className="sched-skeleton">
              {Array.from({ length: 5 }).map((_, col) => (
                <div key={col} className="sched-skeleton__col">
                  <SkeletonBlock width="100%" height={38} />
                  {Array.from({ length: 4 }).map((__, r) => (
                    <SkeletonBlock key={r} width="100%" height={68} subtle={r % 2 === 1} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : calendarModel.columns.length === 0 ? (
          <div className="empty-state" style={{ padding: '42px 24px' }}>
            <CalendarRange size={28} strokeWidth={1.6} />
            <strong>Nenhuma aula alocada nas grades ainda</strong>
            <span className="muted-text" style={{ maxWidth: 460 }}>
              Assim que a direção ou supervisão gerar as grades horárias das turmas, todas as suas
              aulas aparecerão automaticamente neste calendário semanal.
            </span>
          </div>
        ) : (
          <div className="sched-grid-scroll swiss-reveal">
            <div
              className="sched-grid"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, calendarModel.columns.length)}, minmax(168px, 1fr))`,
              }}
            >
              {calendarModel.columns.map((col) => {
                const dayObj = WEEKDAYS.find((w) => w.value === col.day);
                return (
                  <div key={col.day} className="sched-col">
                    <div className="sched-col__head">
                      <div className="sched-col__head-top">
                        <span className="sched-col__day">
                          {dayObj?.full ?? `Dia ${col.day}`}
                        </span>
                        {col.myCount > 0 && (
                          <span className="code-badge">{col.myCount} aula(s)</span>
                        )}
                      </div>
                      <div className="sched-col__head-sub mono">
                        <span>
                          {col.dayStart}–{col.dayEnd}
                        </span>
                      </div>
                    </div>

                    <div className="sched-col__body">
                      {col.nodes.map((node) => {
                        if (node.kind === 'shift') {
                          return (
                            <div key={node.key} className="sched-shift-sep">
                              <span className="eyebrow">{node.label}</span>
                            </div>
                          );
                        }

                        if (node.kind === 'break') {
                          return (
                            <div key={node.key} className="sched-break">
                              <span className="sched-break__label">
                                <Coffee size={11} aria-hidden="true" />
                                {node.label}
                              </span>
                              <span className="sched-break__time mono">
                                {node.startTime}–{node.endTime}
                              </span>
                            </div>
                          );
                        }

                        const lesson = node.lesson;
                        const pastelClass = lesson
                          ? getSubjectPastelClass(lesson.subjectId, subjectColorIndexMap)
                          : '';
                        return (
                          <div
                            key={node.key}
                            className={`sched-cell ${
                              lesson
                                ? `${pastelClass} is-filled sched-cell--teacher-own`
                                : 'is-empty'
                            }`}
                          >
                            <div className="sched-cell__top">
                              <span className="sched-cell__time mono">
                                {node.startTime}–{node.endTime}
                              </span>
                              {lesson && <span className="code-badge">{lesson.subjectCode}</span>}
                            </div>

                            {lesson ? (
                              <>
                                <strong className="sched-cell__subject" title={lesson.subjectName}>
                                  {lesson.subjectName}
                                </strong>
                                <span
                                  className="sched-cell__teacher"
                                  title={lesson.classGroupName}
                                >
                                  {lesson.classGroupName}
                                </span>
                              </>
                            ) : (
                              <span className="sched-cell__empty mono">—</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Card de Compromissos e Solicitações (largura total, simétrico com o calendário) */}
      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Disponibilidade e aprovações</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              {sectionTab === 'commitments'
                ? 'Meus compromissos cadastrados'
                : 'Minhas solicitações de alteração'}
            </h2>
            <p className="page-card__sub">
              {sectionTab === 'commitments'
                ? 'Horários bloqueados na geração de grades. Alterações ou remoções exigem aprovação da gestão.'
                : 'Acompanhe o status e a justificativa das suas solicitações enviadas à direção/supervisão.'}
            </p>
          </div>

          <div className="inline-actions">
            <SegmentedControl<ProfileSectionTab>
              value={sectionTab}
              onChange={setSectionTab}
              options={[
                { value: 'commitments', label: `Compromissos (${commitments.length})` },
                { value: 'requests', label: `Solicitações (${requests.length})` },
              ]}
            />
            <Button
              type="button"
              variant="primary"
              className="btn-sm"
              onClick={() => {
                setError(null);
                setCreateOpen(true);
              }}
            >
              <Plus size={13} />
              Novo compromisso
            </Button>
          </div>
        </div>

        {sectionTab === 'commitments' &&
          (loading ? (
            <AccordionSkeleton rows={4} />
          ) : commitments.length === 0 ? (
            <div className="empty-state">
              <Clock size={24} strokeWidth={1.6} />
              <strong>Nenhum compromisso cadastrado</strong>
              <span className="muted-text">
                Cadastre os dias e horários em que você não pode lecionar para que o gerador respeite
                sua disponibilidade.
              </span>
              <div style={{ marginTop: 10 }}>
                <Button type="button" className="btn-sm" onClick={() => setCreateOpen(true)}>
                  <Plus size={14} />
                  Cadastrar primeiro compromisso
                </Button>
              </div>
            </div>
          ) : (
            <div className="swiss-accordion">
              {commitments.map((c) => (
                <AccordionItem
                  key={c.id}
                  id={c.id}
                  isOpen={commAccordion.isOpen(c.id)}
                  onToggle={commAccordion.toggle}
                  leading={
                    <span className="code-badge">
                      {c.startTime}–{c.endTime}
                    </span>
                  }
                  title={c.title}
                  subtitle={formatDaysShort(c.daysOfWeek)}
                  trailing={
                    c.hasPendingRequest ? (
                      <StatusBadge variant="warning" dot>
                        Solicitação pendente
                      </StatusBadge>
                    ) : (
                      <StatusBadge variant="success" dot>
                        Ativo
                      </StatusBadge>
                    )
                  }
                >
                  <div className="swiss-accordion__meta-grid">
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Motivo informado</span>
                      <span className="swiss-accordion__meta-value">{c.title}</span>
                    </div>
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Dias da semana</span>
                      <span className="swiss-accordion__meta-value mono">
                        {formatDaysShort(c.daysOfWeek)}
                      </span>
                    </div>
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Faixa de horário</span>
                      <span className="swiss-accordion__meta-value mono">
                        {c.startTime}–{c.endTime}
                      </span>
                    </div>
                  </div>

                  <div className="swiss-accordion__footer">
                    <span className="muted-text">
                      {c.hasPendingRequest
                        ? 'Já existe uma solicitação aguardando análise para este compromisso.'
                        : 'Alterações ou remoções são enviadas para aprovação da gestão.'}
                    </span>
                    <div className="inline-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        className="btn-sm"
                        disabled={c.hasPendingRequest}
                        onClick={() => openEditRequestModal(c)}
                      >
                        <Edit3 size={13} />
                        Solicitar alteração
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        className="btn-sm"
                        disabled={c.hasPendingRequest}
                        onClick={() => {
                          setDeleteTarget(c);
                          setDeleteNotes('');
                          setError(null);
                        }}
                      >
                        <Trash2 size={13} />
                        Solicitar remoção
                      </Button>
                    </div>
                  </div>
                </AccordionItem>
              ))}
            </div>
          ))}

        {sectionTab === 'requests' &&
          (loading ? (
            <AccordionSkeleton rows={4} />
          ) : requests.length === 0 ? (
            <div className="empty-state">
              <strong>Nenhuma solicitação enviada ainda</strong>
              <span className="muted-text">
                Quando você solicitar alteração de matérias ou compromissos, o status e a decisão da
                gestão aparecerão aqui.
              </span>
            </div>
          ) : (
            <div className="swiss-accordion">
              {requests.map((req) => {
                const badgeVariant =
                  req.status === 'APPROVED'
                    ? 'success'
                    : req.status === 'REJECTED'
                      ? 'danger'
                      : 'warning';
                const badgeLabel =
                  req.status === 'APPROVED'
                    ? 'Aceita'
                    : req.status === 'REJECTED'
                      ? 'Recusada'
                      : 'Pendente';

                return (
                  <AccordionItem
                    key={req.id}
                    id={req.id}
                    isOpen={reqAccordion.isOpen(req.id)}
                    onToggle={reqAccordion.toggle}
                    leading={
                      <span className="code-badge">{getRequestTypeShortTag(req.requestType)}</span>
                    }
                    title={getRequestTypeLabel(req.requestType)}
                    subtitle={`Enviada em ${formatDate(req.createdAt)}`}
                    trailing={
                      <StatusBadge variant={badgeVariant} dot>
                        {badgeLabel}
                      </StatusBadge>
                    }
                  >
                    <ChangeRequestDiff req={req} />

                    {req.teacherNotes && (
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Sua observação</span>
                        <span className="swiss-accordion__meta-value">{req.teacherNotes}</span>
                      </div>
                    )}

                    {req.status !== 'PENDING' && (
                      <div className="sub-panel">
                        <span className="eyebrow">
                          {req.status === 'APPROVED' ? 'Aceita' : 'Recusada'} por{' '}
                          {req.reviewedByName ?? 'Gestão'}{' '}
                          {req.reviewedAt ? `em ${formatDate(req.reviewedAt)}` : ''}
                        </span>
                        <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                          {req.reviewNotes || 'Sem observações adicionais.'}
                        </span>
                      </div>
                    )}
                  </AccordionItem>
                );
              })}
            </div>
          ))}
      </section>

      {/* Modal 3-Zonas: Cadastrar Novo Compromisso */}
      {createOpen && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-comm-title"
          onClick={() => !submitting && setCreateOpen(false)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateCommitment}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Novo compromisso</span>
                <h2 id="new-comm-title" className="swiss-modal__title">
                  Cadastrar horário indisponível
                </h2>
                <p className="swiss-modal__subtitle">
                  Informe o motivo, dias da semana e faixa de horário bloqueada.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setCreateOpen(false)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <div className="ui-alert ui-alert--info">
                <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div style={{ fontSize: 12 }}>
                  <strong>Transparência:</strong> o motivo, os dias e o horário informados ficam
                  visíveis para a direção e supervisão da escola para validação da grade. Evite
                  inserir diagnósticos médicos ou informações íntimas.
                </div>
              </div>

              <InputField
                id="comm-title"
                label="Motivo do compromisso (visível para direção e supervisão)"
                placeholder="Ex.: Aula em outra instituição, Pós-graduação"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                maxLength={160}
              />

              <div className="ui-field">
                <span className="ui-label">Dias da semana</span>
                <div className="day-toggle-group">
                  {WEEKDAYS.map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      className={`day-toggle ${newDays.includes(d.value) ? 'is-active' : ''}`}
                      onClick={() => toggleDay(newDays, setNewDays, d.value)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-grid-2">
                <InputField
                  id="comm-start"
                  label="Início"
                  type="time"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  required
                />
                <InputField
                  id="comm-end"
                  label="Término"
                  type="time"
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setCreateOpen(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="primary" className="btn-sm" isLoading={submitting}>
                Cadastrar compromisso
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 3-Zonas: Solicitar Alteração de Compromisso */}
      {editTarget && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-comm-title"
          onClick={() => !submitting && setEditTarget(null)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitEditRequest}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Solicitação de alteração</span>
                <h2 id="edit-comm-title" className="swiss-modal__title">
                  Alterar compromisso
                </h2>
                <p className="swiss-modal__subtitle">
                  A alteração será aplicada após aprovação da direção ou supervisão.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setEditTarget(null)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <InputField
                id="edit-comm-title-input"
                label="Novo motivo do compromisso (visível para direção e supervisão)"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                required
                maxLength={160}
              />

              <div className="ui-field">
                <span className="ui-label">Novos dias da semana</span>
                <div className="day-toggle-group">
                  {WEEKDAYS.map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      className={`day-toggle ${editDays.includes(d.value) ? 'is-active' : ''}`}
                      onClick={() => toggleDay(editDays, setEditDays, d.value)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-grid-2">
                <InputField
                  id="edit-comm-start"
                  label="Novo início"
                  type="time"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  required
                />
                <InputField
                  id="edit-comm-end"
                  label="Novo término"
                  type="time"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  required
                />
              </div>

              <InputField
                id="edit-comm-notes"
                label="Observação para a gestão (opcional)"
                placeholder="Ex.: Mudança de horário na outra instituição"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setEditTarget(null)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="primary" className="btn-sm" isLoading={submitting}>
                Enviar para aprovação
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 3-Zonas: Solicitar Remoção de Compromisso */}
      {deleteTarget && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-comm-title"
          onClick={() => !submitting && setDeleteTarget(null)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitDeleteRequest}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Solicitação de remoção</span>
                <h2 id="del-comm-title" className="swiss-modal__title">
                  Remover compromisso?
                </h2>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setDeleteTarget(null)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <div className="sub-panel">
                <strong style={{ fontSize: 13 }}>{deleteTarget.title}</strong>
                <span className="muted-text mono">
                  {formatDaysShort(deleteTarget.daysOfWeek)} · {deleteTarget.startTime}–
                  {deleteTarget.endTime}
                </span>
              </div>

              <InputField
                id="del-comm-notes"
                label="Motivo da remoção (opcional)"
                placeholder="Ex.: Compromisso encerrado, horário agora disponível"
                value={deleteNotes}
                onChange={(e) => setDeleteNotes(e.target.value)}
              />
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setDeleteTarget(null)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="danger" className="btn-sm" isLoading={submitting}>
                Solicitar remoção
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 3-Zonas: Solicitar Alteração de Matérias */}
      {subjectModalOpen && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="req-sub-title"
          onClick={() => !submitting && setSubjectModalOpen(false)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitSubjectsRequest}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Solicitação de alteração</span>
                <h2 id="req-sub-title" className="swiss-modal__title">
                  Alterar minhas matérias
                </h2>
                <p className="swiss-modal__subtitle">
                  Selecione as disciplinas que você leciona e envie para aprovação da gestão.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setSubjectModalOpen(false)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              {error && <Alert variant="error">{error}</Alert>}

              <div className="ui-field">
                <span className="ui-label">
                  Disciplinas da escola ({selectedSubjectIds.length} selecionada(s))
                </span>
                {loadingAllSubjects ? (
                  <span className="muted-text">Carregando disciplinas...</span>
                ) : (
                  <div className="swiss-teacher-picker">
                    {allSubjects.map((s) => {
                      const active = selectedSubjectIds.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`swiss-teacher-option ${active ? 'is-selected' : ''}`}
                          onClick={() => toggleSubjectId(s.id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span className="code-badge">{s.code}</span>
                            <strong style={{ fontSize: 13 }}>{s.name}</strong>
                          </div>
                          <StatusBadge variant={active ? 'success' : 'neutral'}>
                            {active ? 'Selecionada' : 'Não leciona'}
                          </StatusBadge>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <InputField
                id="sub-req-notes"
                label="Observação para a gestão (opcional)"
                placeholder="Ex.: Passei a lecionar Física neste semestre"
                value={subjectNotes}
                onChange={(e) => setSubjectNotes(e.target.value)}
              />
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setSubjectModalOpen(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="btn-sm"
                isLoading={submitting}
                disabled={selectedSubjectIds.length === 0 || loadingAllSubjects}
              >
                Enviar solicitação
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
