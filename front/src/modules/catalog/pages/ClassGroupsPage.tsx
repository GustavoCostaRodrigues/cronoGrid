import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarClock, CalendarPlus, Edit3, FileDown, GraduationCap, Plus, Trash2, X } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  PaginationBar,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import {
  exportClassSchedulesPdf,
  type PdfScheduleInput,
} from '@/modules/scheduling/utils/schedulePdfReport';
import { TeacherClassCalendar } from '@/modules/catalog/components/TeacherClassCalendar';
import type {
  BreakWindow,
  ClassGroupDayOverride,
  ClassGroupDetail,
  ClassScheduleResponse,
  SaveClassGroupPayload,
  SubjectDetail,
} from '@/modules/identity/types/auth.types';

const PAGE_SIZE = 10;

const DAYS = [
  { id: 1, short: 'Seg', full: 'Segunda-feira' },
  { id: 2, short: 'Ter', full: 'Terça-feira' },
  { id: 3, short: 'Qua', full: 'Quarta-feira' },
  { id: 4, short: 'Qui', full: 'Quinta-feira' },
  { id: 5, short: 'Sex', full: 'Sexta-feira' },
  { id: 6, short: 'Sáb', full: 'Sábado' },
];

type EducationLevelKey =
  | 'EM'
  | 'EF1'
  | 'EF2'
  | 'INFANTIL'
  | 'EJA_EF'
  | 'EJA_EM'
  | 'TECNICO';

type ShiftName = 'Matutino' | 'Vespertino' | 'Noturno' | 'Integral';

interface EducationLevelConfig {
  key: EducationLevelKey;
  label: string;
  abbr: string;
  unitLabel: string; // "Ano" | "Período" | "Etapa" | "Módulo"
  ordinalSuffix: 'º' | 'ª';
  years: number[];
}

const EDUCATION_LEVELS: EducationLevelConfig[] = [
  {
    key: 'INFANTIL',
    label: 'Educação Infantil (Ed. Infantil)',
    abbr: 'Ed. Infantil',
    unitLabel: 'Período',
    ordinalSuffix: 'º',
    years: [1, 2, 3, 4, 5],
  },
  {
    key: 'EF1',
    label: 'Ensino Fundamental I (E.F. I)',
    abbr: 'E.F. I',
    unitLabel: 'Ano',
    ordinalSuffix: 'º',
    years: [1, 2, 3, 4, 5],
  },
  {
    key: 'EF2',
    label: 'Ensino Fundamental II (E.F. II)',
    abbr: 'E.F. II',
    unitLabel: 'Ano',
    ordinalSuffix: 'º',
    years: [6, 7, 8, 9],
  },
  {
    key: 'EM',
    label: 'Ensino Médio (E.M.)',
    abbr: 'E.M.',
    unitLabel: 'Ano',
    ordinalSuffix: 'º',
    years: [1, 2, 3],
  },
  {
    key: 'EJA_EF',
    label: 'EJA — Fundamental (EJA Fund.)',
    abbr: 'EJA Fund.',
    unitLabel: 'Etapa',
    ordinalSuffix: 'ª',
    years: [1, 2, 3, 4],
  },
  {
    key: 'EJA_EM',
    label: 'EJA — Ensino Médio (EJA E.M.)',
    abbr: 'EJA E.M.',
    unitLabel: 'Etapa',
    ordinalSuffix: 'ª',
    years: [1, 2, 3],
  },
  {
    key: 'TECNICO',
    label: 'Ensino Técnico (Técnico)',
    abbr: 'Técnico',
    unitLabel: 'Módulo',
    ordinalSuffix: 'º',
    years: [1, 2, 3, 4],
  },
];

const SHIFT_OPTIONS: { value: ShiftName; label: string }[] = [
  { value: 'Matutino', label: 'Matutino' },
  { value: 'Vespertino', label: 'Vespertino' },
  { value: 'Noturno', label: 'Noturno' },
  { value: 'Integral', label: 'Integral (Manhã e Tarde)' },
];

const SECTION_LETTERS = ['', 'A', 'B', 'C', 'D', 'E', 'F'];

function getLevelConfig(key: EducationLevelKey): EducationLevelConfig {
  return EDUCATION_LEVELS.find((l) => l.key === key) ?? EDUCATION_LEVELS[3];
}

function composeClassGroupName(
  year: number,
  sectionLetter: string,
  levelKey: EducationLevelKey,
  shift: ShiftName,
): string {
  const cfg = getLevelConfig(levelKey);
  const sectionPart = sectionLetter ? ` ${sectionLetter}` : '';
  return `${year}${cfg.ordinalSuffix} ${cfg.unitLabel}${sectionPart} ${cfg.abbr} - ${shift}`;
}

function parseClassGroupName(rawName: string): {
  year: number;
  sectionLetter: string;
  levelKey: EducationLevelKey;
  shift: ShiftName;
} {
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();
  const matchedShift: ShiftName =
    SHIFT_OPTIONS.find((s) => lower.endsWith(s.value.toLowerCase()))?.value ?? 'Matutino';

  // Ordena por sigla mais específica primeiro (ex.: E.F. II antes de E.F. I; EJA E.M. antes de E.M.)
  const orderedLevels = [...EDUCATION_LEVELS].sort((a, b) => b.abbr.length - a.abbr.length);

  const matchedLevel =
    orderedLevels.find((l) => lower.includes(l.abbr.toLowerCase())) ??
    (lower.includes('médio') || lower.includes('medio')
      ? getLevelConfig('EM')
      : lower.includes('infantil')
        ? getLevelConfig('INFANTIL')
        : getLevelConfig('EM'));

  const numMatch = trimmed.match(/^(\d{1,2})/);
  const parsedNum = numMatch ? Number(numMatch[1]) : matchedLevel.years[0];
  const safeYear = matchedLevel.years.includes(parsedNum) ? parsedNum : matchedLevel.years[0];

  const letterMatch = trimmed.match(/^\d{1,2}[ºª]?\s+(?:Ano|Período|Etapa|Módulo)\s+([A-F])\b/i);
  const sectionLetter = letterMatch ? letterMatch[1].toUpperCase() : '';

  return {
    year: safeYear,
    sectionLetter,
    levelKey: matchedLevel.key,
    shift: matchedShift,
  };
}

type OverrideMode = 'EXTEND' | 'REPLACE';

interface DayOverrideFormRow {
  dayOfWeek: number;
  mode: OverrideMode;
  extraLessons: number;
  startTime: string;
  endTime: string;
  lessonDurationMinutes: number | null;
  breaks: BreakWindow[] | null;
}

function dayShort(day: number): string {
  return DAYS.find((d) => d.id === day)?.short ?? `D${day}`;
}

function dayFull(day: number): string {
  return DAYS.find((d) => d.id === day)?.full ?? `Dia ${day}`;
}

function parseMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  if (parts.length < 2) return 0;
  return (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
}

function formatMinutes(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function computeDayPeriodCount(
  startRaw: string,
  endRaw: string,
  duration: number,
  breaksRaw: BreakWindow[],
): number {
  const startMin = parseMinutes(startRaw);
  const endMin = parseMinutes(endRaw);
  if (duration <= 0 || endMin <= startMin) return 0;

  const breaks = breaksRaw
    .map((b) => ({ s: parseMinutes(b.startTime), e: parseMinutes(b.endTime) }))
    .filter((b) => b.e > b.s && b.s >= startMin && b.e <= endMin)
    .sort((a, b) => a.s - b.s);

  let cursor = startMin;
  let count = 0;
  let guard = 0;

  while (cursor < endMin && guard++ < 64) {
    const inside = breaks.find((b) => cursor >= b.s && cursor < b.e);
    if (inside) {
      cursor = inside.e;
      continue;
    }
    const slotEnd = cursor + duration;
    const overlapping = breaks.find((b) => b.s >= cursor && b.s < slotEnd);
    if (overlapping) {
      cursor = overlapping.e;
      continue;
    }
    if (slotEnd > endMin) break;
    count++;
    cursor = slotEnd;
  }
  return count;
}

function resolveOverrideWindow(
  row: DayOverrideFormRow,
  defaultStart: string,
  defaultEnd: string,
  defaultDuration: number,
): { startTime: string; endTime: string } {
  if (row.mode === 'EXTEND') {
    const endMin = parseMinutes(defaultEnd) + Math.max(1, row.extraLessons) * defaultDuration;
    return {
      startTime: defaultStart,
      endTime: formatMinutes(endMin),
    };
  }
  return {
    startTime: row.startTime,
    endTime: row.endTime,
  };
}

interface ClassGroupsPageProps {
  token: string;
  canManage: boolean;
  schoolName?: string;
  currentUserId?: string;
}

export function ClassGroupsPage({
  token,
  canManage,
  schoolName = 'Instituição',
  currentUserId = '',
}: ClassGroupsPageProps) {
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<ClassGroupDetail[]>([]);
  const [subjects, setSubjects] = useState<SubjectDetail[]>([]);
  const [schedulesByGroup, setSchedulesByGroup] = useState<Record<string, ClassScheduleResponse>>({});
  const [loadingScheduleIds, setLoadingScheduleIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);
  const [exportingAll, setExportingAll] = useState(false);
  const [exportingGroupId, setExportingGroupId] = useState<string | null>(null);
  const accordion = useAccordionState(false);

  const ensureGroupScheduleLoaded = useCallback(
    async (groupId: string, force = false) => {
      if ((!force && schedulesByGroup[groupId]) || loadingScheduleIds[groupId]) return;
      setLoadingScheduleIds((prev) => ({ ...prev, [groupId]: true }));
      try {
        const data = await authApi.getClassSchedule(token, groupId);
        setSchedulesByGroup((prev) => ({ ...prev, [groupId]: data }));
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Erro ao carregar o calendário semanal da turma.',
        );
      } finally {
        setLoadingScheduleIds((prev) => ({ ...prev, [groupId]: false }));
      }
    },
    [token, schedulesByGroup, loadingScheduleIds],
  );

  function handleToggleAccordion(groupId: string) {
    const willOpen = !accordion.isOpen(groupId);
    accordion.toggle(groupId);
    if (willOpen) {
      void ensureGroupScheduleLoaded(groupId);
    }
  }

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [classYear, setClassYear] = useState<number>(3);
  const [classSection, setClassSection] = useState<string>('');
  const [educationLevel, setEducationLevel] = useState<EducationLevelKey>('EM');
  const [classShift, setClassShift] = useState<ShiftName>('Matutino');
  const [schoolDays, setSchoolDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [defaultStartTime, setDefaultStartTime] = useState('07:00');
  const [defaultEndTime, setDefaultEndTime] = useState('11:30');
  const [lessonDuration, setLessonDuration] = useState('50');
  const [breaks, setBreaks] = useState<BreakWindow[]>([
    { label: 'Intervalo', startTime: '09:30', endTime: '09:50' },
  ]);
  const [dayOverrides, setDayOverrides] = useState<DayOverrideFormRow[]>([]);
  const [subjectLessons, setSubjectLessons] = useState<Record<string, number>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [gList, sList] = await Promise.all([
        authApi.listClassGroups(token),
        authApi.listSubjects(token),
      ]);
      setGroups(gList);
      setSubjects(sList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar turmas.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openCreateModal() {
    setEditingId(null);
    setEducationLevel('EM');
    setClassYear(1);
    setClassSection('');
    setClassShift('Matutino');
    setSchoolDays([1, 2, 3, 4, 5]);
    setDefaultStartTime('07:00');
    setDefaultEndTime('11:30');
    setLessonDuration('50');
    setBreaks([{ label: 'Intervalo', startTime: '09:30', endTime: '09:50' }]);
    setDayOverrides([]);
    setSubjectLessons({});
    setModalError(null);
    setEditorOpen(true);
  }

  function openEditModal(group: ClassGroupDetail) {
    setEditingId(group.id);
    const parsed = parseClassGroupName(group.name);
    setEducationLevel(parsed.levelKey);
    setClassYear(parsed.year);
    setClassSection(parsed.sectionLetter);
    setClassShift(parsed.shift);
    setSchoolDays([...group.schoolDays]);
    setDefaultStartTime(group.defaultStartTime);
    setDefaultEndTime(group.defaultEndTime);
    setLessonDuration(String(group.lessonDurationMinutes));
    setBreaks(group.breaks.map((b) => ({ ...b })));

    const defStartMin = parseMinutes(group.defaultStartTime);
    const defEndMin = parseMinutes(group.defaultEndTime);
    const defDur = group.lessonDurationMinutes;

    setDayOverrides(
      group.dayOverrides.map((o) => {
        const ovStart = parseMinutes(o.startTime);
        const ovEnd = parseMinutes(o.endTime);
        const isCleanExtension =
          o.lessonDurationMinutes === null &&
          ovStart === defStartMin &&
          ovEnd > defEndMin &&
          defDur > 0 &&
          (ovEnd - defEndMin) % defDur === 0;

        return {
          dayOfWeek: o.dayOfWeek,
          mode: isCleanExtension ? 'EXTEND' : 'REPLACE',
          extraLessons: isCleanExtension ? Math.max(1, (ovEnd - defEndMin) / defDur) : 1,
          startTime: o.startTime,
          endTime: o.endTime,
          lessonDurationMinutes: o.lessonDurationMinutes,
          breaks: o.breaks,
        };
      }),
    );

    const map: Record<string, number> = {};
    for (const s of group.subjects) map[s.subjectId] = s.weeklyLessons;
    setSubjectLessons(map);
    setModalError(null);
    setEditorOpen(true);
  }

  function toggleDay(dayId: number) {
    setSchoolDays((prev) =>
      prev.includes(dayId)
        ? prev.filter((d) => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b),
    );
  }

  function addBreak() {
    setBreaks((prev) => [...prev, { label: 'Intervalo', startTime: '10:00', endTime: '10:20' }]);
  }

  function addOverride(mode: OverrideMode) {
    const used = new Set(dayOverrides.map((o) => o.dayOfWeek));
    const nextDay = schoolDays.find((d) => !used.has(d)) ?? schoolDays[0] ?? 5;
    const dur = Math.max(15, Number(lessonDuration) || 50);
    const extendedEnd = formatMinutes(parseMinutes(defaultEndTime) + dur);

    setDayOverrides((prev) => [
      ...prev,
      {
        dayOfWeek: nextDay,
        mode,
        extraLessons: 1,
        startTime: defaultStartTime,
        endTime: mode === 'EXTEND' ? extendedEnd : defaultEndTime,
        lessonDurationMinutes: null,
        breaks: null,
      },
    ]);
  }

  function switchOverrideMode(idx: number, nextMode: OverrideMode) {
    const dur = Math.max(15, Number(lessonDuration) || 50);
    setDayOverrides((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        if (nextMode === 'EXTEND') {
          const extra = Math.max(1, item.extraLessons || 1);
          return {
            ...item,
            mode: 'EXTEND',
            extraLessons: extra,
            startTime: defaultStartTime,
            endTime: formatMinutes(parseMinutes(defaultEndTime) + extra * dur),
          };
        }
        const resolved = resolveOverrideWindow(item, defaultStartTime, defaultEndTime, dur);
        return {
          ...item,
          mode: 'REPLACE',
          startTime: resolved.startTime,
          endTime: resolved.endTime,
        };
      }),
    );
  }

  function toggleSubject(subjectId: string) {
    setSubjectLessons((prev) => {
      const next = { ...prev };
      if (next[subjectId]) delete next[subjectId];
      else next[subjectId] = 2;
      return next;
    });
  }

  const activeLevelConfig = useMemo(() => getLevelConfig(educationLevel), [educationLevel]);

  const generatedName = useMemo(
    () => composeClassGroupName(classYear, classSection, educationLevel, classShift),
    [classYear, classSection, educationLevel, classShift],
  );

  function applyShiftSchedulePreset(nextShift: ShiftName) {
    if (editingId) return;
    if (nextShift === 'Matutino') {
      setDefaultStartTime('07:00');
      setDefaultEndTime('11:30');
      setBreaks([{ label: 'Intervalo', startTime: '09:30', endTime: '09:50' }]);
    } else if (nextShift === 'Vespertino') {
      setDefaultStartTime('13:00');
      setDefaultEndTime('17:30');
      setBreaks([{ label: 'Intervalo', startTime: '15:30', endTime: '15:50' }]);
    } else if (nextShift === 'Noturno') {
      setDefaultStartTime('19:00');
      setDefaultEndTime('22:30');
      setBreaks([{ label: 'Intervalo', startTime: '20:40', endTime: '20:55' }]);
    } else if (nextShift === 'Integral') {
      setDefaultStartTime('07:30');
      setDefaultEndTime('16:20');
      setBreaks([
        { label: 'Intervalo Manhã', startTime: '09:10', endTime: '09:30' },
        { label: 'Almoço', startTime: '12:00', endTime: '13:30' },
        { label: 'Intervalo Tarde', startTime: '15:10', endTime: '15:30' },
      ]);
    }
  }

  function handleEducationLevelChange(nextKey: EducationLevelKey) {
    const cfg = getLevelConfig(nextKey);
    setEducationLevel(nextKey);
    if (!cfg.years.includes(classYear)) {
      setClassYear(cfg.years[0]);
    }
  }

  function handleShiftChange(nextShift: ShiftName) {
    setClassShift(nextShift);
    applyShiftSchedulePreset(nextShift);
  }

  const parsedDuration = Math.max(15, Number(lessonDuration) || 50);

  const modalCapacitySummary = useMemo(() => {
    const standardPerDay = computeDayPeriodCount(
      defaultStartTime,
      defaultEndTime,
      parsedDuration,
      breaks,
    );
    const overrideByDay = new Map(dayOverrides.map((o) => [o.dayOfWeek, o]));

    let totalWeeklySlots = 0;
    for (const day of schoolDays) {
      const ov = overrideByDay.get(day);
      if (ov) {
        const win = resolveOverrideWindow(ov, defaultStartTime, defaultEndTime, parsedDuration);
        totalWeeklySlots += computeDayPeriodCount(
          win.startTime,
          win.endTime,
          ov.lessonDurationMinutes ?? parsedDuration,
          ov.breaks ?? breaks,
        );
      } else {
        totalWeeklySlots += standardPerDay;
      }
    }

    const totalSelectedLessons = Object.values(subjectLessons).reduce((a, b) => a + b, 0);
    return { standardPerDay, totalWeeklySlots, totalSelectedLessons };
  }, [schoolDays, defaultStartTime, defaultEndTime, parsedDuration, breaks, dayOverrides, subjectLessons]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setModalError(null);

    const duplicate = groups.find(
      (g) => g.id !== editingId && g.name.trim().toLowerCase() === generatedName.toLowerCase(),
    );
    if (duplicate) {
      setModalError(
        `Já existe uma turma cadastrada como "${generatedName}". Caso haja mais de uma turma no mesmo ano e turno, selecione uma identificação (A, B, C...).`,
      );
      return;
    }

    const normalizedOverrides: ClassGroupDayOverride[] = dayOverrides.map((ov) => {
      const win = resolveOverrideWindow(ov, defaultStartTime, defaultEndTime, parsedDuration);
      return {
        dayOfWeek: ov.dayOfWeek,
        startTime: win.startTime,
        endTime: win.endTime,
        lessonDurationMinutes: ov.mode === 'EXTEND' ? null : ov.lessonDurationMinutes,
        breaks: ov.breaks,
      };
    });

    const payload: SaveClassGroupPayload = {
      name: generatedName,
      schoolDays,
      defaultStartTime,
      defaultEndTime,
      lessonDurationMinutes: parsedDuration,
      breaks,
      dayOverrides: normalizedOverrides,
      subjects: Object.entries(subjectLessons).map(([subjectId, weeklyLessons]) => ({
        subjectId,
        weeklyLessons: Math.max(1, weeklyLessons),
      })),
    };

    setIsSaving(true);
    try {
      if (editingId) {
        await authApi.updateClassGroup(token, editingId, payload);
        setSchedulesByGroup((prev) => {
          const next = { ...prev };
          delete next[editingId];
          return next;
        });
        if (accordion.isOpen(editingId)) {
          void ensureGroupScheduleLoaded(editingId, true);
        }
      } else {
        await authApi.createClassGroup(token, payload);
      }
      setEditorOpen(false);
      await loadData();
    } catch (err) {
      setModalError(err instanceof ApiClientError ? err.message : 'Erro ao salvar turma.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(group: ClassGroupDetail) {
    setError(null);
    setPdfMessage(null);
    try {
      await authApi.deleteClassGroup(token, group.id);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao remover turma.');
    }
  }

  async function handleExportSinglePdf(group: ClassGroupDetail) {
    setError(null);
    setPdfMessage(null);
    setExportingGroupId(group.id);
    try {
      const schedule = await authApi.getClassSchedule(token, group.id);
      if (!schedule.hasSchedule || schedule.entries.length === 0) {
        setError(
          `A turma "${group.name}" ainda não possui grade horária gerada. Gere a grade na tela Grades Horárias antes de exportar o PDF.`,
        );
        return;
      }
      const filteredSchedule =
        !canManage && currentUserId
          ? {
              ...schedule,
              entries: schedule.entries.filter((e) => e.teacherUserId === currentUserId),
            }
          : schedule;
      await exportClassSchedulesPdf({
        schoolName,
        items: [{ schedule: filteredSchedule, groupDetail: group }],
      });
      setPdfMessage(`PDF da turma "${group.name}" baixado com sucesso.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível gerar o PDF desta turma.',
      );
    } finally {
      setExportingGroupId(null);
    }
  }

  async function handleExportAllPdf() {
    if (groups.length === 0) return;
    setError(null);
    setPdfMessage(null);
    setExportingAll(true);
    try {
      const settled = await Promise.all(
        groups.map(async (group) => {
          const schedule = await authApi.getClassSchedule(token, group.id);
          return { schedule, groupDetail: group };
        }),
      );

      const ready: PdfScheduleInput[] = settled
        .filter((item) => item.schedule.hasSchedule && item.schedule.entries.length > 0)
        .map((item) =>
          !canManage && currentUserId
            ? {
                ...item,
                schedule: {
                  ...item.schedule,
                  entries: item.schedule.entries.filter((e) => e.teacherUserId === currentUserId),
                },
              }
            : item,
        );

      if (ready.length === 0) {
        setError(
          'Nenhuma turma cadastrada possui grade horária gerada ainda. Gere ao menos uma grade na tela Grades Horárias antes de exportar.',
        );
        return;
      }

      await exportClassSchedulesPdf({
        schoolName,
        items: ready,
      });

      const skipped = groups.length - ready.length;
      setPdfMessage(
        skipped > 0
          ? `PDF gerado com ${ready.length} turma(s) (1 grade por página). ${skipped} turma(s) ainda sem grade gerada foram ignoradas.`
          : `PDF gerado com todas as ${ready.length} turma(s) (1 grade por página).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível gerar o PDF completo das turmas.',
      );
    } finally {
      setExportingAll(false);
    }
  }

  const paged = groups.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page-stack">
      {error && <Alert variant="error">{error}</Alert>}
      {pdfMessage && <Alert variant="success">{pdfMessage}</Alert>}

      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Estrutura letiva</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Turmas cadastradas
            </h2>
          </div>

          <div className="inline-actions">
            <span className="mono muted-text">{groups.length} turma(s)</span>
            {groups.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => void handleExportAllPdf()}
                isLoading={exportingAll}
                disabled={exportingGroupId !== null}
              >
                <FileDown size={14} />
                PDF de todas as turmas
              </Button>
            )}
            {canManage && (
              <Button className="btn-sm" onClick={openCreateModal}>
                <Plus size={14} />
                Nova turma
              </Button>
            )}
          </div>
        </div>

        {loading ? (
          <AccordionSkeleton rows={4} />
        ) : groups.length === 0 ? (
          <div className="empty-state">
            <GraduationCap size={24} />
            <strong>Nenhuma turma cadastrada</strong>
            <span>
              {canManage
                ? 'Clique em "Nova turma" para definir horários, intervalos e disciplinas.'
                : 'Ainda não há turmas cadastradas pela direção ou supervisão.'}
            </span>
          </div>
        ) : (
          <div className="swiss-reveal">
            <div className="swiss-accordion">
              {paged.map((group) => {
                const totalLessons = group.subjects.reduce((acc, s) => acc + s.weeklyLessons, 0);
                const cachedSchedule = schedulesByGroup[group.id] ?? null;
                const myLessonsCount =
                  cachedSchedule && currentUserId
                    ? cachedSchedule.entries.filter((e) => e.teacherUserId === currentUserId).length
                    : null;

                return (
                  <AccordionItem
                    key={group.id}
                    id={group.id}
                    isOpen={accordion.isOpen(group.id)}
                    onToggle={handleToggleAccordion}
                    title={group.name}
                    subtitle={
                      <span>
                        {group.schoolDays.map(dayShort).join(', ')} ·{' '}
                        <span className="mono">
                          {group.defaultStartTime}–{group.defaultEndTime} ({group.lessonDurationMinutes} min)
                        </span>
                      </span>
                    }
                    trailing={
                      canManage ? (
                        <>
                          {group.dayOverrides.length > 0 && (
                            <StatusBadge variant="warning">
                              <span className="mono">{group.dayOverrides.length} extraord.</span>
                            </StatusBadge>
                          )}
                          <StatusBadge variant="neutral">
                            <span className="mono">
                              {group.subjects.length} mat. · {totalLessons} aulas/sem
                            </span>
                          </StatusBadge>
                        </>
                      ) : myLessonsCount !== null ? (
                        <StatusBadge variant={myLessonsCount > 0 ? 'success' : 'neutral'}>
                          <span className="mono">
                            {myLessonsCount} {myLessonsCount === 1 ? 'aula sua' : 'aulas suas'}
                          </span>
                        </StatusBadge>
                      ) : (
                        <StatusBadge variant="neutral">Ver calendário</StatusBadge>
                      )
                    }
                  >
                    {canManage ? (
                      <>
                        <div className="swiss-accordion__meta-grid">
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Dias letivos</span>
                            <span className="swiss-accordion__meta-value">
                              {group.schoolDays.map(dayFull).join(', ')}
                            </span>
                          </div>
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Horário padrão</span>
                            <span className="swiss-accordion__meta-value mono">
                              {group.defaultStartTime} às {group.defaultEndTime} ({group.lessonDurationMinutes}{' '}
                              min/aula)
                            </span>
                          </div>
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Intervalos</span>
                            <span className="swiss-accordion__meta-value mono">
                              {group.breaks.length === 0
                                ? '--'
                                : group.breaks.map((b) => `${b.label} ${b.startTime}–${b.endTime}`).join(', ')}
                            </span>
                          </div>
                        </div>

                        <TeacherClassCalendar
                          group={group}
                          schedule={cachedSchedule}
                          loading={Boolean(loadingScheduleIds[group.id])}
                          currentUserId={currentUserId}
                          mode="full"
                        />
                      </>
                    ) : (
                      <TeacherClassCalendar
                        group={group}
                        schedule={cachedSchedule}
                        loading={Boolean(loadingScheduleIds[group.id])}
                        currentUserId={currentUserId}
                        mode="teacher"
                      />
                    )}

                    <div className="swiss-accordion__footer">
                      <span className="muted-text">
                        {canManage
                          ? 'Exporte a grade em PDF ou edite a estrutura desta turma'
                          : 'Exporte a grade semanal desta turma em PDF'}
                      </span>
                      <div className="inline-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          className="btn-sm"
                          onClick={() => void handleExportSinglePdf(group)}
                          isLoading={exportingGroupId === group.id}
                          disabled={exportingAll}
                        >
                          <FileDown size={13} />
                          Baixar PDF
                        </Button>
                        {canManage && (
                          <>
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              onClick={() => openEditModal(group)}
                            >
                              <Edit3 size={13} />
                              Editar turma
                            </Button>
                            <Button
                              variant="danger"
                              className="btn-sm"
                              onClick={() => void handleDelete(group)}
                            >
                              <Trash2 size={13} />
                              Remover
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </AccordionItem>
                );
              })}
            </div>

            <PaginationBar
              totalItems={groups.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="turmas"
            />
          </div>
        )}
      </section>

      {/* Modal Swiss de Cadastro / Edição (3 zonas fixas) */}
      {editorOpen && canManage && (
        <div className="swiss-modal-backdrop" role="dialog" aria-modal="true">
          <form className="swiss-modal swiss-modal--wide" onSubmit={handleSave}>
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">{editingId ? 'Edição de turma' : 'Nova turma'}</span>
                <h2 className="swiss-modal__title">
                  {editingId ? 'Editar configuração da turma' : 'Cadastrar turma'}
                </h2>
                <p className="swiss-modal__subtitle">
                  Defina horário padrão, intervalos, aulas extras (ex.: 6º horário) ou dias com turno diferente.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setEditorOpen(false)}
                aria-label="Fechar"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              {modalError && <Alert variant="error">{modalError}</Alert>}

              {/* Identificação Padronizada da Turma (Ano + Nível de Ensino + Turno + Letra opcional) */}
              <div className="sub-panel">
                <div className="sub-panel__head">
                  <span className="eyebrow">Identificação padronizada da turma</span>
                  <span className="code-badge">{generatedName}</span>
                </div>

                <div className="form-grid-4">
                  <div className="ui-field">
                    <label htmlFor="cg-level" className="ui-label">
                      Nível de ensino
                    </label>
                    <select
                      id="cg-level"
                      className="ui-input"
                      value={educationLevel}
                      onChange={(e) =>
                        handleEducationLevelChange(e.target.value as EducationLevelKey)
                      }
                    >
                      {EDUCATION_LEVELS.map((lvl) => (
                        <option key={lvl.key} value={lvl.key}>
                          {lvl.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ui-field">
                    <label htmlFor="cg-year" className="ui-label">
                      {activeLevelConfig.unitLabel}
                    </label>
                    <select
                      id="cg-year"
                      className="ui-input mono"
                      value={classYear}
                      onChange={(e) => setClassYear(Number(e.target.value))}
                    >
                      {activeLevelConfig.years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                          {activeLevelConfig.ordinalSuffix} {activeLevelConfig.unitLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ui-field">
                    <label htmlFor="cg-shift" className="ui-label">
                      Turno
                    </label>
                    <select
                      id="cg-shift"
                      className="ui-input"
                      value={classShift}
                      onChange={(e) => handleShiftChange(e.target.value as ShiftName)}
                    >
                      {SHIFT_OPTIONS.map((shift) => (
                        <option key={shift.value} value={shift.value}>
                          {shift.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ui-field">
                    <label htmlFor="cg-section" className="ui-label">
                      Turma (opcional)
                    </label>
                    <select
                      id="cg-section"
                      className="ui-input mono"
                      value={classSection}
                      onChange={(e) => setClassSection(e.target.value)}
                    >
                      {SECTION_LETTERS.map((letter) => (
                        <option key={letter || 'unica'} value={letter}>
                          {letter ? `Turma ${letter}` : 'Única (sem letra)'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 11px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--control-stroke)',
                    backgroundColor: 'var(--card-bg)',
                  }}
                >
                  <span className="eyebrow">Nome gerado automaticamente</span>
                  <strong style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
                    {generatedName}
                  </strong>
                </div>
              </div>

              <div className="ui-field">
                <span className="ui-label">Dias letivos padrão</span>
                <div className="day-toggle-group">
                  {DAYS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`day-toggle ${schoolDays.includes(d.id) ? 'is-active' : ''}`}
                      onClick={() => toggleDay(d.id)}
                    >
                      {d.short}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-grid-3">
                <InputField
                  id="cg-start"
                  type="time"
                  label="Início padrão"
                  className="mono"
                  value={defaultStartTime}
                  onChange={(e) => setDefaultStartTime(e.target.value)}
                  required
                />
                <InputField
                  id="cg-end"
                  type="time"
                  label="Término padrão"
                  className="mono"
                  value={defaultEndTime}
                  onChange={(e) => setDefaultEndTime(e.target.value)}
                  required
                />
                <InputField
                  id="cg-dur"
                  type="number"
                  min={15}
                  max={180}
                  label="Duração de 1 aula (min)"
                  className="mono"
                  value={lessonDuration}
                  onChange={(e) => setLessonDuration(e.target.value)}
                  required
                />
              </div>

              {/* Intervalos */}
              <div className="sub-panel">
                <div className="sub-panel__head">
                  <div>
                    <span className="eyebrow">Intervalos padrão</span>
                    <div className="muted-text mono" style={{ fontSize: 11.5 }}>
                      Turno padrão comporta {modalCapacitySummary.standardPerDay} aula(s)/dia
                    </div>
                  </div>
                  <Button type="button" variant="secondary" className="btn-sm" onClick={addBreak}>
                    <Plus size={13} />
                    Adicionar intervalo
                  </Button>
                </div>
                {breaks.length === 0 ? (
                  <span className="empty-val">Sem intervalos</span>
                ) : (
                  breaks.map((brk, idx) => (
                    <div key={idx} className="form-grid-4" style={{ alignItems: 'end' }}>
                      <InputField
                        id={`brk-lbl-${idx}`}
                        label="Rótulo"
                        value={brk.label}
                        onChange={(e) =>
                          setBreaks((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)),
                          )
                        }
                      />
                      <InputField
                        id={`brk-start-${idx}`}
                        type="time"
                        label="Início"
                        className="mono"
                        value={brk.startTime}
                        onChange={(e) =>
                          setBreaks((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, startTime: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <InputField
                        id={`brk-end-${idx}`}
                        type="time"
                        label="Fim"
                        className="mono"
                        value={brk.endTime}
                        onChange={(e) =>
                          setBreaks((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, endTime: e.target.value } : item)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        className="btn-sm"
                        onClick={() => setBreaks((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={13} />
                        Remover
                      </Button>
                    </div>
                  ))
                )}
              </div>

              {/* Horários extraordinários: 2 modos claros (Estender c/ 6º horário OU Substituir dia) */}
              <div className="sub-panel">
                <div className="sub-panel__head" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <span className="eyebrow">Aulas extras e horários extraordinários</span>
                    <div className="muted-text">
                      Acrescente 6º horário em dias específicos ou substitua o início/término de um dia.
                    </div>
                  </div>
                  <div className="inline-actions">
                    <Button
                      type="button"
                      variant="primary"
                      className="btn-sm"
                      onClick={() => addOverride('EXTEND')}
                    >
                      <CalendarPlus size={13} />
                      + Aula extra (6º horário)
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="btn-sm"
                      onClick={() => addOverride('REPLACE')}
                    >
                      <CalendarClock size={13} />
                      + Alterar turno do dia
                    </Button>
                  </div>
                </div>

                {dayOverrides.length === 0 ? (
                  <span className="muted-text">
                    Todos os dias seguem o horário padrão ({defaultStartTime}–{defaultEndTime}).
                  </span>
                ) : (
                  dayOverrides.map((ov, idx) => {
                    const resolved = resolveOverrideWindow(
                      ov,
                      defaultStartTime,
                      defaultEndTime,
                      parsedDuration,
                    );
                    const dayPeriods = computeDayPeriodCount(
                      resolved.startTime,
                      resolved.endTime,
                      ov.lessonDurationMinutes ?? parsedDuration,
                      ov.breaks ?? breaks,
                    );

                    return (
                      <div
                        key={idx}
                        style={{
                          padding: '11px 12px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--control-stroke)',
                          backgroundColor: 'var(--card-bg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div className="inline-actions">
                            <select
                              aria-label="Dia da semana"
                              className="ui-input"
                              style={{ width: 155, height: 32, fontWeight: 600 }}
                              value={ov.dayOfWeek}
                              onChange={(e) =>
                                setDayOverrides((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, dayOfWeek: Number(e.target.value) } : item,
                                  ),
                                )
                              }
                            >
                              {DAYS.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.full}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label="Modo do horário extraordinário"
                              className="ui-input"
                              style={{ width: 220, height: 32 }}
                              value={ov.mode}
                              onChange={(e) =>
                                switchOverrideMode(idx, e.target.value as OverrideMode)
                              }
                            >
                              <option value="EXTEND">Acrescentar aula(s) extra(s)</option>
                              <option value="REPLACE">Substituir início e término</option>
                            </select>
                          </div>

                          <div className="inline-actions">
                            <span className="code-badge">
                              {resolved.startTime}–{resolved.endTime} · {dayPeriods} aulas
                            </span>
                            <Button
                              type="button"
                              variant="secondary"
                              className="btn-sm"
                              onClick={() =>
                                setDayOverrides((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label="Remover exceção do dia"
                            >
                              <Trash2 size={13} />
                            </Button>
                          </div>
                        </div>

                        {ov.mode === 'EXTEND' ? (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                              flexWrap: 'wrap',
                            }}
                          >
                            <div className="inline-actions">
                              <span className="ui-label" style={{ fontSize: 12 }}>
                                Aulas extras após {defaultEndTime}:
                              </span>
                              {[1, 2, 3].map((qty) => (
                                <button
                                  key={qty}
                                  type="button"
                                  className={`day-toggle mono ${ov.extraLessons === qty ? 'is-active' : ''}`}
                                  onClick={() =>
                                    setDayOverrides((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, extraLessons: qty } : item,
                                      ),
                                    )
                                  }
                                >
                                  +{qty} {qty === 1 ? 'aula' : 'aulas'}
                                </button>
                              ))}
                            </div>
                            <span className="muted-text mono" style={{ fontSize: 11.5 }}>
                              Mantém {defaultStartTime}–{defaultEndTime} + estende até {resolved.endTime}
                            </span>
                          </div>
                        ) : (
                          <div className="form-grid-2">
                            <InputField
                              id={`ov-start-${idx}`}
                              type="time"
                              label="Início neste dia"
                              className="mono"
                              value={ov.startTime}
                              onChange={(e) =>
                                setDayOverrides((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, startTime: e.target.value } : item,
                                  ),
                                )
                              }
                            />
                            <InputField
                              id={`ov-end-${idx}`}
                              type="time"
                              label="Término neste dia"
                              className="mono"
                              value={ov.endTime}
                              onChange={(e) =>
                                setDayOverrides((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, endTime: e.target.value } : item,
                                  ),
                                )
                              }
                            />
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Matérias vinculadas */}
              <div className="sub-panel">
                <span className="eyebrow">Matérias vinculadas e carga semanal</span>
                {subjects.length === 0 ? (
                  <span className="muted-text">
                    Nenhuma matéria cadastrada ainda. Cadastre matérias na tela Matérias primeiro.
                  </span>
                ) : (
                  <div className="audit-list">
                    {subjects.map((sub) => {
                      const active = Boolean(subjectLessons[sub.id]);
                      return (
                        <div key={sub.id} className="audit-item">
                          <label
                            style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                          >
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => toggleSubject(sub.id)}
                            />
                            <span>
                              <strong className="mono">{sub.code}</strong> · {sub.name}
                            </span>
                          </label>
                          {active && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                type="number"
                                min={1}
                                max={30}
                                className="ui-input mono"
                                style={{ width: 68, height: 30, padding: '0 8px' }}
                                value={subjectLessons[sub.id]}
                                onChange={(e) =>
                                  setSubjectLessons((prev) => ({
                                    ...prev,
                                    [sub.id]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                              />
                              <span className="muted-text">aulas/sem</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <div className="inline-actions">
                <span className="muted-text mono">
                  {modalCapacitySummary.totalSelectedLessons}/{modalCapacitySummary.totalWeeklySlots}{' '}
                  horários na semana
                </span>
                {modalCapacitySummary.totalSelectedLessons > modalCapacitySummary.totalWeeklySlots && (
                  <StatusBadge variant="danger">Excede capacidade da grade</StatusBadge>
                )}
              </div>
              <div className="inline-actions">
                <Button
                  type="button"
                  variant="secondary"
                  className="btn-sm"
                  onClick={() => setEditorOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" className="btn-sm" isLoading={isSaving}>
                  {editingId ? 'Salvar alterações' : 'Cadastrar turma'}
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
