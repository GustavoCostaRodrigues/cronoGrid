import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CalendarClock,
  CalendarRange,
  Check,
  ChevronDown,
  Coffee,
  FileDown,
  GripVertical,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ApiClientError, type ApiDiagnosticItem } from '@/shared/api/apiClient';
import { Alert, Button } from '@/shared/components/Primitives';
import {
  AccordionItem,
  SegmentedControl,
  SkeletonBlock,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import { exportClassSchedulesPdf } from '@/modules/scheduling/utils/schedulePdfReport';
import {
  buildSubjectColorIndexMap,
  getSubjectPastelClass,
} from '@/modules/scheduling/utils/subjectPastelPalette';
import type {
  ClassDayScheduleInfo,
  ClassGroupDetail,
  ClassScheduleResponse,
  ClassScheduleSlot,
  ManualScheduleEntryInput,
  ScheduleEntry,
  TeacherSlotBlock,
} from '@/modules/identity/types/auth.types';

interface SchedulesPageProps {
  token: string;
  canManage: boolean;
  schoolName?: string;
  currentUserId?: string;
  onNavigate?: (path: string) => void;
}

type ViewTab = 'grid' | 'subjects';

const DAY_SHORT: Record<number, string> = {
  1: 'Segunda',
  2: 'Terça',
  3: 'Quarta',
  4: 'Quinta',
  5: 'Sexta',
  6: 'Sábado',
  7: 'Domingo',
};

const DAY_FULL: Record<number, string> = {
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
  7: 'Domingo',
};

function slotKey(day: number, period: number): string {
  return `${day}:${period}`;
}

function normalizeSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function serializeEntries(entries: ScheduleEntry[]): string {
  return JSON.stringify(
    [...entries]
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.periodIndex - b.periodIndex)
      .map((e) => `${e.dayOfWeek}:${e.periodIndex}:${e.subjectId}:${e.teacherUserId}`),
  );
}

interface DraftViolation {
  key: string;
  code: string;
  message: string;
}

function validateDraftEntries(
  entries: ScheduleEntry[],
  blockedSlots: TeacherSlotBlock[],
): { violations: DraftViolation[]; violatingKeys: Set<string> } {
  const violations: DraftViolation[] = [];
  const violatingKeys = new Set<string>();

  const blockMap = new Map<string, TeacherSlotBlock[]>();
  for (const b of blockedSlots) {
    const k = `${b.teacherUserId}:${b.dayOfWeek}:${b.periodIndex}`;
    const list = blockMap.get(k) ?? [];
    list.push(b);
    blockMap.set(k, list);
  }

  for (const entry of entries) {
    const blocks = blockMap.get(`${entry.teacherUserId}:${entry.dayOfWeek}:${entry.periodIndex}`);
    if (blocks && blocks.length > 0) {
      const sk = slotKey(entry.dayOfWeek, entry.periodIndex);
      violatingKeys.add(sk);
      for (const b of blocks) {
        violations.push({
          key: sk,
          code: b.kind === 'COMMITMENT' ? 'COMPROMISSO' : 'CHOQUE',
          message: `${entry.teacherName} indisponível em ${DAY_FULL[entry.dayOfWeek] ?? `Dia ${entry.dayOfWeek}`} (${entry.startTime}–${entry.endTime}): ${b.reason}.`,
        });
      }
    }
  }

  const byDay = new Map<number, ScheduleEntry[]>();
  for (const entry of entries) {
    const list = byDay.get(entry.dayOfWeek) ?? [];
    list.push(entry);
    byDay.set(entry.dayOfWeek, list);
  }

  for (const [day, dayEntries] of byDay.entries()) {
    const ordered = [...dayEntries].sort((a, b) => a.periodIndex - b.periodIndex);
    for (let i = 0; i <= ordered.length - 3; i++) {
      const a = ordered[i];
      const b = ordered[i + 1];
      const c = ordered[i + 2];
      if (
        b.periodIndex === a.periodIndex + 1 &&
        c.periodIndex === b.periodIndex + 1 &&
        a.subjectId === b.subjectId &&
        b.subjectId === c.subjectId
      ) {
        violatingKeys.add(slotKey(a.dayOfWeek, a.periodIndex));
        violatingKeys.add(slotKey(b.dayOfWeek, b.periodIndex));
        violatingKeys.add(slotKey(c.dayOfWeek, c.periodIndex));
        violations.push({
          key: slotKey(a.dayOfWeek, a.periodIndex),
          code: '3 SEGUIDAS',
          message: `${DAY_FULL[day] ?? `Dia ${day}`}: ${a.subjectName} com 3 aulas seguidas (${a.startTime}–${c.endTime}). Máximo permitido: 2.`,
        });
      }
    }
  }

  return { violations, violatingKeys };
}

function applySlotSwap(
  currentEntries: ScheduleEntry[],
  sourceSlot: ClassScheduleSlot,
  targetSlot: ClassScheduleSlot,
): ScheduleEntry[] {
  const sourceKey = slotKey(sourceSlot.dayOfWeek, sourceSlot.periodIndex);
  const targetKey = slotKey(targetSlot.dayOfWeek, targetSlot.periodIndex);
  if (sourceKey === targetKey) return currentEntries;

  const sourceEntry = currentEntries.find(
    (e) => slotKey(e.dayOfWeek, e.periodIndex) === sourceKey,
  );
  const targetEntry = currentEntries.find(
    (e) => slotKey(e.dayOfWeek, e.periodIndex) === targetKey,
  );

  if (!sourceEntry) return currentEntries;

  const next = currentEntries.filter(
    (e) =>
      slotKey(e.dayOfWeek, e.periodIndex) !== sourceKey &&
      slotKey(e.dayOfWeek, e.periodIndex) !== targetKey,
  );

  next.push({
    ...sourceEntry,
    dayOfWeek: targetSlot.dayOfWeek,
    periodIndex: targetSlot.periodIndex,
    startTime: targetSlot.startTime,
    endTime: targetSlot.endTime,
    hasBreakAfter: targetSlot.hasBreakAfter,
  });

  if (targetEntry) {
    next.push({
      ...targetEntry,
      dayOfWeek: sourceSlot.dayOfWeek,
      periodIndex: sourceSlot.periodIndex,
      startTime: sourceSlot.startTime,
      endTime: sourceSlot.endTime,
      hasBreakAfter: sourceSlot.hasBreakAfter,
    });
  }

  return next;
}

export function SchedulesPage({
  token,
  canManage,
  schoolName = 'Instituição',
  currentUserId,
  onNavigate,
}: SchedulesPageProps) {
  const [classGroups, setClassGroups] = useState<ClassGroupDetail[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ViewTab>('grid');

  // Combobox de busca de turmas
  const [classSearch, setClassSearch] = useState('');
  const [classMenuOpen, setClassMenuOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const comboboxRef = useRef<HTMLDivElement | null>(null);

  const [scheduleData, setScheduleData] = useState<ClassScheduleResponse | null>(null);
  const [draftEntries, setDraftEntries] = useState<ScheduleEntry[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRegenerateOpen, setConfirmRegenerateOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<ApiDiagnosticItem[]>([]);
  const [success, setSuccess] = useState<string | null>(null);

  // Drag-and-Drop via Pointer Events (card 100% sólido e integral, sem fantasma translúcido do navegador)
  const [dragState, setDragState] = useState<{
    sourceKey: string;
    entry: ScheduleEntry;
    slot: ClassScheduleSlot;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    isConflict: boolean;
  } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const dragOverKeyRef = useRef<string | null>(null);
  const pendingDragRef = useRef<{
    sourceKey: string;
    entry: ScheduleEntry;
    slot: ClassScheduleSlot;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    isConflict: boolean;
  } | null>(null);
  const justDraggedRef = useRef(false);

  const draggedKey = dragState?.sourceKey ?? null;

  // Modal de edição individual
  const [editingSlot, setEditingSlot] = useState<ClassScheduleSlot | null>(null);
  const [modalSubjectId, setModalSubjectId] = useState<string>('');
  const [modalTeacherId, setModalTeacherId] = useState<string>('');
  const [modalSwapTarget, setModalSwapTarget] = useState<string>('');

  const accordion = useAccordionState(false);

  useEffect(() => {
    let active = true;
    async function loadGroups() {
      setLoadingGroups(true);
      setError(null);
      try {
        const groups = await authApi.listClassGroups(token);
        if (!active) return;
        setClassGroups(groups);
        if (groups.length > 0) {
          setSelectedClassId((prev) =>
            prev && groups.some((g) => g.id === prev) ? prev : groups[0].id,
          );
        }
      } catch (err) {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar turmas.');
        }
      } finally {
        if (active) setLoadingGroups(false);
      }
    }
    void loadGroups();
    return () => {
      active = false;
    };
  }, [token]);

  const loadSchedule = useCallback(
    async (classId: string) => {
      if (!classId) {
        setScheduleData(null);
        setDraftEntries([]);
        return;
      }
      setLoadingSchedule(true);
      setError(null);
      setDiagnostics([]);
      setSuccess(null);
      setDragState(null);
      setDragOverKey(null);
      dragOverKeyRef.current = null;
      pendingDragRef.current = null;
      try {
        const data = await authApi.getClassSchedule(token, classId);
        setScheduleData(data);
        setDraftEntries(data.entries);
      } catch (err) {
        setScheduleData(null);
        setDraftEntries([]);
        if (err instanceof ApiClientError) {
          setError(err.message);
          setDiagnostics(err.diagnostics);
        } else {
          setError('Não foi possível carregar a grade horária da turma.');
        }
      } finally {
        setLoadingSchedule(false);
      }
    },
    [token],
  );

  useEffect(() => {
    if (selectedClassId) {
      void loadSchedule(selectedClassId);
    }
  }, [selectedClassId, loadSchedule]);

  const selectedClassGroup = useMemo(
    () => classGroups.find((g) => g.id === selectedClassId) ?? null,
    [classGroups, selectedClassId],
  );

  // Sincroniza o texto do campo de busca quando a turma selecionada muda (com o menu fechado)
  useEffect(() => {
    if (!classMenuOpen && selectedClassGroup) {
      setClassSearch(selectedClassGroup.name);
    }
  }, [selectedClassGroup, classMenuOpen]);

  // Fecha o combobox ao clicar fora
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (comboboxRef.current && !comboboxRef.current.contains(e.target as Node)) {
        setClassMenuOpen(false);
        if (selectedClassGroup) setClassSearch(selectedClassGroup.name);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [selectedClassGroup]);

  const filteredClassGroups = useMemo(() => {
    const q = normalizeSearch(classSearch);
    if (!q || (selectedClassGroup && normalizeSearch(selectedClassGroup.name) === q && classMenuOpen)) {
      return classGroups;
    }
    return classGroups.filter((cg) => {
      const hay = normalizeSearch(`${cg.name} ${cg.defaultStartTime} ${cg.defaultEndTime}`);
      return hay.includes(q);
    });
  }, [classGroups, classSearch, selectedClassGroup, classMenuOpen]);

  function selectClassFromSearch(group: ClassGroupDetail) {
    setSelectedClassId(group.id);
    setClassSearch(group.name);
    setClassMenuOpen(false);
    setHighlightedIdx(0);
  }

  const isDirty = useMemo(() => {
    if (!scheduleData) return false;
    return serializeEntries(draftEntries) !== serializeEntries(scheduleData.entries);
  }, [draftEntries, scheduleData]);

  const hasActiveGrid = Boolean(scheduleData && (scheduleData.hasSchedule || draftEntries.length > 0));

  const entryBySlot = useMemo(() => {
    const map = new Map<string, ScheduleEntry>();
    for (const e of draftEntries) {
      map.set(slotKey(e.dayOfWeek, e.periodIndex), e);
    }
    return map;
  }, [draftEntries]);

  const slotByKey = useMemo(() => {
    const map = new Map<string, ClassScheduleSlot>();
    for (const sl of scheduleData?.slots ?? []) {
      map.set(slotKey(sl.dayOfWeek, sl.periodIndex), sl);
    }
    return map;
  }, [scheduleData]);

  const slotsByDay = useMemo(() => {
    const map = new Map<number, ClassScheduleSlot[]>();
    for (const sl of scheduleData?.slots ?? []) {
      const list = map.get(sl.dayOfWeek) ?? [];
      list.push(sl);
      map.set(sl.dayOfWeek, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.periodIndex - b.periodIndex);
    }
    return map;
  }, [scheduleData]);

  const dayScheduleByDay = useMemo(() => {
    const map = new Map<number, ClassDayScheduleInfo>();
    if (scheduleData?.daySchedules && scheduleData.daySchedules.length > 0) {
      for (const ds of scheduleData.daySchedules) {
        map.set(ds.dayOfWeek, ds);
      }
      return map;
    }

    if (scheduleData && selectedClassGroup) {
      for (const day of scheduleData.schoolDays) {
        const ov = selectedClassGroup.dayOverrides.find((o) => o.dayOfWeek === day);
        map.set(day, {
          dayOfWeek: day,
          startTime: ov ? ov.startTime : selectedClassGroup.defaultStartTime,
          endTime: ov ? ov.endTime : selectedClassGroup.defaultEndTime,
          lessonDurationMinutes:
            ov?.lessonDurationMinutes ?? selectedClassGroup.lessonDurationMinutes,
          isExtraordinary: Boolean(ov),
          breaks: (ov?.breaks ?? selectedClassGroup.breaks).map((b) => ({
            label: b.label || 'Intervalo',
            startTime: b.startTime,
            endTime: b.endTime,
          })),
        });
      }
    }
    return map;
  }, [scheduleData, selectedClassGroup]);

  const extraordinaryDays = useMemo(
    () =>
      Array.from(dayScheduleByDay.values())
        .filter((d) => d.isExtraordinary)
        .sort((a, b) => a.dayOfWeek - b.dayOfWeek),
    [dayScheduleByDay],
  );

  const blockedByTeacherSlot = useMemo(() => {
    const map = new Map<string, TeacherSlotBlock[]>();
    for (const b of scheduleData?.blockedTeacherSlots ?? []) {
      const k = `${b.teacherUserId}:${b.dayOfWeek}:${b.periodIndex}`;
      const list = map.get(k) ?? [];
      list.push(b);
      map.set(k, list);
    }
    return map;
  }, [scheduleData]);

  const validation = useMemo(
    () => validateDraftEntries(draftEntries, scheduleData?.blockedTeacherSlots ?? []),
    [draftEntries, scheduleData],
  );

  const dragHoverPreview = useMemo(() => {
    if (!draggedKey || !dragOverKey || draggedKey === dragOverKey || !scheduleData) {
      return null;
    }
    const sourceSlot = slotByKey.get(draggedKey);
    const targetSlot = slotByKey.get(dragOverKey);
    if (!sourceSlot || !targetSlot) return null;

    const simulated = applySlotSwap(draftEntries, sourceSlot, targetSlot);
    const check = validateDraftEntries(simulated, scheduleData.blockedTeacherSlots);
    const targetViolated =
      check.violatingKeys.has(dragOverKey) || check.violatingKeys.has(draggedKey);
    const targetOccupied = entryBySlot.has(dragOverKey);

    let shortReason: string | null = null;
    if (targetViolated) {
      const rel = check.violations.find((v) => v.key === dragOverKey || v.key === draggedKey);
      shortReason = rel?.code ?? 'CONFLITO';
    }

    return {
      isConflict: targetViolated,
      actionLabel: targetOccupied ? 'Trocar' : 'Mover',
      shortReason,
    };
  }, [draggedKey, dragOverKey, scheduleData, slotByKey, draftEntries, entryBySlot]);

  const subjectAllocationStats = useMemo(() => {
    const bySubject = new Map<string, ScheduleEntry[]>();
    for (const e of draftEntries) {
      const list = bySubject.get(e.subjectId) ?? [];
      list.push(e);
      bySubject.set(e.subjectId, list);
    }
    return bySubject;
  }, [draftEntries]);

  const totalRequiredLessons = useMemo(
    () => (scheduleData?.subjects ?? []).reduce((acc, s) => acc + s.weeklyLessons, 0),
    [scheduleData],
  );

  const subjectsWithoutTeacher = useMemo(
    () => (scheduleData?.subjects ?? []).filter((s) => s.candidateTeachers.length === 0),
    [scheduleData],
  );

  const subjectColorIndexMap = useMemo(
    () =>
      buildSubjectColorIndexMap([
        ...(scheduleData?.subjects ?? []).map((s) => ({
          subjectId: s.subjectId,
          subjectName: s.subjectName,
        })),
        ...draftEntries.map((e) => ({
          subjectId: e.subjectId,
          subjectName: e.subjectName,
        })),
      ]),
    [scheduleData, draftEntries],
  );

  async function handleGenerate(replaceExisting: boolean) {
    if (!selectedClassId) return;
    // Fecha o modal imediatamente ao confirmar para exibir o skeleton da própria tela
    setConfirmRegenerateOpen(false);
    setGenerating(true);
    setError(null);
    setDiagnostics([]);
    setSuccess(null);
    try {
      const generated = await authApi.generateClassSchedule(token, selectedClassId, replaceExisting);
      setScheduleData(generated);
      setDraftEntries(generated.entries);
      setActiveTab('grid');
      setSuccess(
        `Grade gerada sem conflitos (${generated.entries.length} aulas distribuídas em ${generated.schedule?.solveTimeMs ?? 0} ms).`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'SCHEDULE_ALREADY_EXISTS') {
          setConfirmRegenerateOpen(true);
          return;
        }
        setError(err.message);
        setDiagnostics(err.diagnostics);
      } else {
        setError('Não foi possível gerar a grade horária.');
      }
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveManual() {
    if (!selectedClassId || !scheduleData) return;
    if (validation.violations.length > 0) {
      setError('Corrija os conflitos destacados antes de salvar.');
      return;
    }

    setSaving(true);
    setError(null);
    setDiagnostics([]);
    setSuccess(null);
    try {
      const payload: ManualScheduleEntryInput[] = draftEntries.map((e) => ({
        dayOfWeek: e.dayOfWeek,
        periodIndex: e.periodIndex,
        subjectId: e.subjectId,
        teacherUserId: e.teacherUserId,
      }));
      const saved = await authApi.saveManualSchedule(token, selectedClassId, payload);
      setScheduleData(saved);
      setDraftEntries(saved.entries);
      setSuccess('Alterações salvas com sucesso.');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        setDiagnostics(err.diagnostics);
      } else {
        setError('Não foi possível salvar as alterações.');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleDiscardEdits() {
    if (!scheduleData) return;
    setDraftEntries(scheduleData.entries);
    setError(null);
    setDiagnostics([]);
    setSuccess(null);
  }

  // --- Drag-and-Drop com Pointer Events (card sólido 100% opaco seguindo o cursor) ---
  function handleCellPointerDown(
    e: ReactPointerEvent<HTMLDivElement>,
    slot: ClassScheduleSlot,
    entry: ScheduleEntry | undefined,
    isConflict: boolean,
  ) {
    if (!canManage || !entry || e.button !== 0) return;

    const sk = slotKey(slot.dayOfWeek, slot.periodIndex);
    const rect = e.currentTarget.getBoundingClientRect();
    pendingDragRef.current = {
      sourceKey: sk,
      entry,
      slot,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      isConflict,
    };
  }

  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      const pending = pendingDragRef.current;
      if (pending && !dragState) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist < 6) return;

        document.body.classList.add('is-dragging-schedule');
        setDragState({
          sourceKey: pending.sourceKey,
          entry: pending.entry,
          slot: pending.slot,
          x: e.clientX - pending.offsetX,
          y: e.clientY - pending.offsetY,
          offsetX: pending.offsetX,
          offsetY: pending.offsetY,
          width: pending.width,
          height: pending.height,
          isConflict: pending.isConflict,
        });
      }

      if (dragState || pendingDragRef.current) {
        if (dragState) {
          setDragState((prev) =>
            prev
              ? {
                  ...prev,
                  x: e.clientX - prev.offsetX,
                  y: e.clientY - prev.offsetY,
                }
              : null,
          );
        }

        const el = document.elementFromPoint(e.clientX, e.clientY);
        const cellEl = el?.closest<HTMLElement>('[data-slot-key]');
        const targetKey = cellEl?.dataset.slotKey ?? null;
        if (dragOverKeyRef.current !== targetKey) {
          dragOverKeyRef.current = targetKey;
          setDragOverKey(targetKey);
        }
      }
    }

    function finishDrag(applyDrop: boolean) {
      document.body.classList.remove('is-dragging-schedule');
      const activeSource = dragState?.sourceKey ?? null;
      const targetKey = dragOverKeyRef.current;

      pendingDragRef.current = null;
      dragOverKeyRef.current = null;
      setDragState(null);
      setDragOverKey(null);

      if (!activeSource) return;

      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 160);

      if (!applyDrop || !targetKey || targetKey === activeSource) return;

      const sourceSlot = slotByKey.get(activeSource);
      const targetSlot = slotByKey.get(targetKey);
      if (!sourceSlot || !targetSlot) return;

      setDraftEntries((prev) => applySlotSwap(prev, sourceSlot, targetSlot));
      setSuccess(null);
      setError(null);
      setDiagnostics([]);
    }

    function handlePointerUp() {
      if (dragState || pendingDragRef.current) {
        finishDrag(true);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && (dragState || pendingDragRef.current)) {
        finishDrag(false);
      }
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('is-dragging-schedule');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dragState, slotByKey]);

  // --- Modal de Edição ---
  function openSlotEditor(slot: ClassScheduleSlot) {
    if (!canManage || !scheduleData || justDraggedRef.current) return;
    const existing = entryBySlot.get(slotKey(slot.dayOfWeek, slot.periodIndex));
    setEditingSlot(slot);
    setModalSwapTarget('');

    if (existing) {
      setModalSubjectId(existing.subjectId);
      setModalTeacherId(existing.teacherUserId);
    } else if (scheduleData.subjects.length > 0) {
      const pendingSub =
        scheduleData.subjects.find(
          (s) => (subjectAllocationStats.get(s.subjectId)?.length ?? 0) < s.weeklyLessons,
        ) ?? scheduleData.subjects[0];
      setModalSubjectId(pendingSub.subjectId);
      setModalTeacherId(pickPreferredTeacher(pendingSub.subjectId, slot));
    } else {
      setModalSubjectId('');
      setModalTeacherId('');
    }
  }

  function pickPreferredTeacher(subjectId: string, slot: ClassScheduleSlot): string {
    const sub = scheduleData?.subjects.find((s) => s.subjectId === subjectId);
    if (!sub || sub.candidateTeachers.length === 0) return '';

    const existingForSub = draftEntries.find((e) => e.subjectId === subjectId);
    if (existingForSub) {
      const blocks = blockedByTeacherSlot.get(
        `${existingForSub.teacherUserId}:${slot.dayOfWeek}:${slot.periodIndex}`,
      );
      if (!blocks || blocks.length === 0) {
        return existingForSub.teacherUserId;
      }
    }

    const freeTeacher = sub.candidateTeachers.find((t) => {
      const blocks = blockedByTeacherSlot.get(
        `${t.teacherUserId}:${slot.dayOfWeek}:${slot.periodIndex}`,
      );
      return !blocks || blocks.length === 0;
    });
    return freeTeacher?.teacherUserId ?? sub.candidateTeachers[0].teacherUserId;
  }

  function handleModalSubjectChange(nextSubjectId: string) {
    setModalSubjectId(nextSubjectId);
    if (editingSlot) {
      setModalTeacherId(pickPreferredTeacher(nextSubjectId, editingSlot));
    }
  }

  const modalPreviewCheck = useMemo(() => {
    if (!editingSlot || !scheduleData || !modalSubjectId || !modalTeacherId) {
      return { blockedReasons: [] as string[], exceedsConsecutive: false };
    }
    const blocks =
      blockedByTeacherSlot.get(
        `${modalTeacherId}:${editingSlot.dayOfWeek}:${editingSlot.periodIndex}`,
      ) ?? [];
    const blockedReasons = blocks.map((b) => b.reason);

    const simulated = draftEntries.filter(
      (e) => !(e.dayOfWeek === editingSlot.dayOfWeek && e.periodIndex === editingSlot.periodIndex),
    );
    const sameDay = [
      ...simulated.filter((e) => e.dayOfWeek === editingSlot.dayOfWeek),
      {
        dayOfWeek: editingSlot.dayOfWeek,
        periodIndex: editingSlot.periodIndex,
        subjectId: modalSubjectId,
      } as ScheduleEntry,
    ].sort((a, b) => a.periodIndex - b.periodIndex);

    let exceedsConsecutive = false;
    for (let i = 0; i <= sameDay.length - 3; i++) {
      if (
        sameDay[i + 1].periodIndex === sameDay[i].periodIndex + 1 &&
        sameDay[i + 2].periodIndex === sameDay[i + 1].periodIndex + 1 &&
        sameDay[i].subjectId === sameDay[i + 1].subjectId &&
        sameDay[i + 1].subjectId === sameDay[i + 2].subjectId
      ) {
        exceedsConsecutive = true;
        break;
      }
    }

    return { blockedReasons, exceedsConsecutive };
  }, [editingSlot, scheduleData, modalSubjectId, modalTeacherId, blockedByTeacherSlot, draftEntries]);

  function handleApplySlotEdit() {
    if (!editingSlot || !scheduleData) return;

    if (modalSwapTarget) {
      const targetSlot = slotByKey.get(modalSwapTarget);
      if (!targetSlot) return;
      setDraftEntries((prev) => applySlotSwap(prev, editingSlot, targetSlot));
      setEditingSlot(null);
      setSuccess(null);
      return;
    }

    const sub = scheduleData.subjects.find((s) => s.subjectId === modalSubjectId);
    const teacher = sub?.candidateTeachers.find((t) => t.teacherUserId === modalTeacherId);
    if (!sub || !teacher) return;

    const next = draftEntries.filter(
      (e) => !(e.dayOfWeek === editingSlot.dayOfWeek && e.periodIndex === editingSlot.periodIndex),
    );
    next.push({
      dayOfWeek: editingSlot.dayOfWeek,
      periodIndex: editingSlot.periodIndex,
      startTime: editingSlot.startTime,
      endTime: editingSlot.endTime,
      hasBreakAfter: editingSlot.hasBreakAfter,
      subjectId: sub.subjectId,
      subjectName: sub.subjectName,
      subjectCode: sub.subjectCode,
      teacherUserId: teacher.teacherUserId,
      teacherName: teacher.fullName,
    });

    setDraftEntries(next);
    setEditingSlot(null);
    setSuccess(null);
  }

  function handleClearSlot() {
    if (!editingSlot) return;
    setDraftEntries((prev) =>
      prev.filter(
        (e) => !(e.dayOfWeek === editingSlot.dayOfWeek && e.periodIndex === editingSlot.periodIndex),
      ),
    );
    setEditingSlot(null);
    setSuccess(null);
  }

  function getBreakInfoAfterSlot(slot: ClassScheduleSlot, nextSlot?: ClassScheduleSlot) {
    if (!slot.hasBreakAfter) return null;
    if (slot.breakAfterStartTime && slot.breakAfterEndTime) {
      return {
        label: slot.breakAfterLabel || 'Intervalo',
        startTime: slot.breakAfterStartTime,
        endTime: slot.breakAfterEndTime,
      };
    }
    const dayInfo = dayScheduleByDay.get(slot.dayOfWeek);
    if (dayInfo && nextSlot) {
      const matched = dayInfo.breaks.find(
        (b) => b.startTime >= slot.endTime && b.endTime <= nextSlot.startTime,
      );
      if (matched) return matched;
    }
    return {
      label: 'Intervalo',
      startTime: slot.endTime,
      endTime: nextSlot?.startTime ?? '',
    };
  }

  const activeModalSubject = useMemo(
    () => scheduleData?.subjects.find((s) => s.subjectId === modalSubjectId) ?? null,
    [scheduleData, modalSubjectId],
  );

  const defaultStart =
    scheduleData?.defaultStartTime ?? selectedClassGroup?.defaultStartTime ?? '--:--';
  const defaultEnd = scheduleData?.defaultEndTime ?? selectedClassGroup?.defaultEndTime ?? '--:--';
  const defaultDur =
    scheduleData?.defaultLessonDurationMinutes ?? selectedClassGroup?.lessonDurationMinutes ?? 50;

  if (!loadingGroups && classGroups.length === 0) {
    return (
      <div className="page-stack">
        <section className="page-card">
          <div className="empty-state">
            <CalendarRange size={28} strokeWidth={1.6} />
            <strong>Nenhuma turma cadastrada</strong>
            <p className="muted-text" style={{ margin: 0, maxWidth: 420 }}>
              Cadastre ao menos uma turma com horários e disciplinas para gerar a grade horária.
            </p>
            {canManage && onNavigate && (
              <div style={{ marginTop: 12 }}>
                <Button className="btn-sm" onClick={() => onNavigate('/turmas')}>
                  Cadastrar primeira turma
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      {/* Barra de Comando Estruturada — cada campo claramente rotulado e separado por hairline 1px */}
      <section className="sched-command-strip" aria-label="Configuração da turma selecionada">
        <div className="sched-command-cell sched-command-cell--picker">
          <label htmlFor="schedule-class-search" className="eyebrow">
            Turma selecionada
          </label>
          {loadingGroups ? (
            <SkeletonBlock width="100%" height={36} />
          ) : (
            <div className="sched-class-combobox" ref={comboboxRef}>
              <div className="ui-input-wrap">
                <span className="ui-input-icon" aria-hidden="true">
                  <Search size={14} />
                </span>
                <input
                  id="schedule-class-search"
                  type="text"
                  role="combobox"
                  aria-expanded={classMenuOpen}
                  aria-controls="schedule-class-listbox"
                  aria-autocomplete="list"
                  autoComplete="off"
                  placeholder="Buscar turma pelo nome..."
                  className="ui-input ui-input--with-left-icon ui-input--with-right-action sched-class-select"
                  value={classSearch}
                  disabled={generating || saving}
                  onFocus={(e) => {
                    setClassMenuOpen(true);
                    setHighlightedIdx(0);
                    e.currentTarget.select();
                  }}
                  onChange={(e) => {
                    setClassSearch(e.target.value);
                    setClassMenuOpen(true);
                    setHighlightedIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setClassMenuOpen(true);
                      setHighlightedIdx((prev) =>
                        filteredClassGroups.length === 0
                          ? 0
                          : (prev + 1) % filteredClassGroups.length,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setClassMenuOpen(true);
                      setHighlightedIdx((prev) =>
                        filteredClassGroups.length === 0
                          ? 0
                          : (prev - 1 + filteredClassGroups.length) % filteredClassGroups.length,
                      );
                    } else if (e.key === 'Enter' && classMenuOpen) {
                      e.preventDefault();
                      const chosen = filteredClassGroups[highlightedIdx] ?? filteredClassGroups[0];
                      if (chosen) selectClassFromSearch(chosen);
                    } else if (e.key === 'Escape') {
                      setClassMenuOpen(false);
                      if (selectedClassGroup) setClassSearch(selectedClassGroup.name);
                    }
                  }}
                />
                {classMenuOpen && classSearch ? (
                  <button
                    type="button"
                    className="ui-input-action"
                    aria-label="Limpar busca"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setClassSearch('');
                      setHighlightedIdx(0);
                    }}
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ui-input-action"
                    aria-label={classMenuOpen ? 'Fechar lista de turmas' : 'Abrir lista de turmas'}
                    disabled={generating || saving}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setClassMenuOpen((prev) => !prev)}
                  >
                    <ChevronDown
                      size={14}
                      style={{
                        transform: classMenuOpen ? 'rotate(180deg)' : 'none',
                        transition: 'transform 140ms ease',
                      }}
                    />
                  </button>
                )}
              </div>

              {classMenuOpen && (
                <div
                  id="schedule-class-listbox"
                  role="listbox"
                  className="sched-class-combobox__menu"
                >
                  {filteredClassGroups.length === 0 ? (
                    <div className="sched-class-combobox__empty">
                      Nenhuma turma encontrada para "{classSearch}"
                    </div>
                  ) : (
                    filteredClassGroups.map((cg, idx) => {
                      const isSelected = cg.id === selectedClassId;
                      const isHighlighted = idx === highlightedIdx;
                      return (
                        <button
                          key={cg.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={[
                            'sched-class-combobox__item',
                            isSelected ? 'is-selected' : '',
                            isHighlighted ? 'is-highlighted' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={() => selectClassFromSearch(cg)}
                        >
                          <div className="sched-class-combobox__item-main">
                            <strong>{cg.name}</strong>
                            <span className="mono">
                              {cg.defaultStartTime}–{cg.defaultEndTime} · {cg.subjects.length} mat.
                            </span>
                          </div>
                          {isSelected && (
                            <Check size={14} className="sched-class-combobox__check" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Turno padrão</span>
          {loadingSchedule || !scheduleData ? (
            <SkeletonBlock width={110} height={22} />
          ) : (
            <>
              <strong className="sched-command-val mono">
                {defaultStart}–{defaultEnd}
              </strong>
              <span className="sched-command-sub">
                Aula de <span className="mono">{defaultDur} min</span>
                {extraordinaryDays.length > 0 && (
                  <>
                    {' '}
                    ·{' '}
                    <span className="sched-command-warn">
                      Extraordinário ({extraordinaryDays.map((d) => DAY_SHORT[d.dayOfWeek].slice(0, 3)).join(', ')})
                    </span>
                  </>
                )}
              </span>
            </>
          )}
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Carga semanal</span>
          {loadingSchedule || !scheduleData ? (
            <SkeletonBlock width={90} height={22} />
          ) : (
            <>
              <strong className="sched-command-val mono">
                {draftEntries.length}
                <span className="sched-command-val-muted">/{totalRequiredLessons} aulas</span>
              </strong>
              <span className="sched-command-sub">
                <span className="mono">{scheduleData.subjects.length}</span> disciplinas ·{' '}
                <span className="mono">{scheduleData.slots.length}</span> horários na grade
              </span>
            </>
          )}
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell sched-command-cell--view">
          <span className="eyebrow">Visualização</span>
          {scheduleData ? (
            <SegmentedControl<ViewTab>
              value={activeTab}
              onChange={setActiveTab}
              options={[
                { value: 'grid', label: 'Grade Semanal' },
                { value: 'subjects', label: `Disciplinas (${scheduleData.subjects.length})` },
              ]}
            />
          ) : (
            <SkeletonBlock width={180} height={36} />
          )}
        </div>
      </section>

      {/* Alertas pontuais */}
      {success && <Alert variant="success">{success}</Alert>}
      {error && diagnostics.length === 0 && <Alert variant="error">{error}</Alert>}

      {diagnostics.length > 0 && (
        <section className="swiss-diag-panel" role="alert">
          <div className="swiss-diag-panel__head">
            <AlertTriangle size={15} aria-hidden="true" />
            <div>
              <strong>Não foi possível gerar uma grade válida com as restrições atuais</strong>
              {scheduleData?.hasSchedule && (
                <span className="muted-text" style={{ marginLeft: 8 }}>
                  (a grade anterior foi mantida intacta)
                </span>
              )}
            </div>
          </div>
          <ul className="swiss-diag-list">
            {diagnostics.map((d, idx) => (
              <li key={`${d.code}-${idx}`} className="swiss-diag-item">
                <span>{d.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {validation.violations.length > 0 && (
        <section className="swiss-diag-panel" role="alert">
          <div className="swiss-diag-panel__head">
            <AlertTriangle size={15} aria-hidden="true" />
            <strong>Conflito detectado na organização atual — ajuste antes de salvar</strong>
          </div>
          <ul className="swiss-diag-list">
            {validation.violations.map((v, idx) => (
              <li key={`${v.key}-${idx}`} className="swiss-diag-item">
                <span className="swiss-badge swiss-badge--danger mono">{v.code}</span>
                <span>{v.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Conteúdo Principal */}
      {activeTab === 'grid' ? (
        <section className="sched-frame">
          {loadingSchedule || generating ? (
            <div className="sched-loading-state">
              <div className="sched-loading-state__head">
                <span className="eyebrow">
                  {generating
                    ? 'Calculando melhor combinação de aulas sem conflitos...'
                    : 'Carregando estrutura da turma...'}
                </span>
              </div>
              <div className="sched-skeleton">
                {Array.from({ length: 5 }).map((_, col) => (
                  <div key={col} className="sched-skeleton__col">
                    <SkeletonBlock width="100%" height={44} />
                    {Array.from({ length: 5 }).map((__, r) => (
                      <SkeletonBlock key={r} width="100%" height={72} subtle={r % 2 === 1} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ) : !scheduleData ? (
            <div className="empty-state">
              <strong>Selecione uma turma acima</strong>
            </div>
          ) : !hasActiveGrid ? (
            /* =================================================================
               ESTÚDIO DE GERAÇÃO (Estado Principal antes da primeira grade)
               ================================================================= */
            <div className="sched-studio swiss-reveal">
              <div className="sched-studio__primary">
                <span className="eyebrow">Geração automática de horários</span>
                <h2 className="sched-studio__title">
                  Montar grade semanal de {scheduleData.classGroupName}
                </h2>
                <p className="sched-studio__desc">
                  Distribua automaticamente as <strong className="mono">{totalRequiredLessons}</strong>{' '}
                  aulas previstas para esta turma nos{' '}
                  <strong className="mono">{scheduleData.slots.length}</strong> horários disponíveis,
                  garantindo zero conflitos e permitindo ajustes manuais depois.
                </p>

                <div className="sched-studio__rules">
                  <div className="sched-rule-row">
                    <span className="sched-rule-row__icon" aria-hidden="true">
                      <Check size={14} />
                    </span>
                    <div>
                      <strong>Limite de aulas consecutivas</strong>
                      <span>Nunca aloca mais de 2 aulas seguidas da mesma disciplina no mesmo dia.</span>
                    </div>
                  </div>

                  <div className="sched-rule-row">
                    <span className="sched-rule-row__icon" aria-hidden="true">
                      <Check size={14} />
                    </span>
                    <div>
                      <strong>Compromissos dos professores</strong>
                      <span>Bloqueia automaticamente os horários ocupados na agenda de cada docente.</span>
                    </div>
                  </div>

                  <div className="sched-rule-row">
                    <span className="sched-rule-row__icon" aria-hidden="true">
                      <Check size={14} />
                    </span>
                    <div>
                      <strong>Zero choque entre turmas</strong>
                      <span>Impede que um professor seja escalado em duas turmas no mesmo horário.</span>
                    </div>
                  </div>
                </div>

                {subjectsWithoutTeacher.length > 0 && (
                  <Alert variant="error">
                    <strong>Atenção:</strong> {subjectsWithoutTeacher.length} disciplina(s) desta turma ainda
                    não têm professor vinculado ({subjectsWithoutTeacher.map((s) => s.subjectName).join(', ')}).
                  </Alert>
                )}

                {canManage ? (
                  <div className="sched-studio__cta-block">
                    <button
                      type="button"
                      className="sched-hero-cta"
                      onClick={() => void handleGenerate(false)}
                      disabled={generating || scheduleData.subjects.length === 0}
                    >
                      <span className="sched-hero-cta__icon" aria-hidden="true">
                        <Sparkles size={18} />
                      </span>
                      <span className="sched-hero-cta__text">
                        <strong>Gerar Grade Horária Automaticamente</strong>
                        <span>
                          Alocar {totalRequiredLessons} aulas sem conflitos para {scheduleData.classGroupName}
                        </span>
                      </span>
                      <ArrowRight size={18} className="sched-hero-cta__arrow" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <Alert variant="info">
                    A grade horária desta turma ainda não foi gerada pela direção ou supervisão.
                  </Alert>
                )}
              </div>

              <div className="sched-studio__divider" aria-hidden="true" />

              {/* Coluna Direita: Raio-X dos dias, intervalos e horários extraordinários da turma */}
              <div className="sched-studio__blueprint">
                <div className="sched-studio__blueprint-head">
                  <div>
                    <span className="eyebrow">Estrutura da turma</span>
                    <h3 className="sched-studio__blueprint-title">Dias letivos e intervalos</h3>
                  </div>
                  <span className="swiss-badge swiss-badge--neutral mono">
                    {scheduleData.schoolDays.length} dias
                  </span>
                </div>

                <div className="sched-blueprint-days">
                  {scheduleData.schoolDays.map((day) => {
                    const dayInfo = dayScheduleByDay.get(day);
                    const daySlots = slotsByDay.get(day) ?? [];
                    const isExtra = Boolean(dayInfo?.isExtraordinary);
                    const breaks = dayInfo?.breaks ?? [];

                    return (
                      <div
                        key={day}
                        className={`sched-blueprint-day ${isExtra ? 'is-extraordinary' : ''}`}
                      >
                        <div className="sched-blueprint-day__top">
                          <div className="sched-blueprint-day__name">
                            <strong>{DAY_FULL[day] ?? `Dia ${day}`}</strong>
                            {isExtra && (
                              <span className="sched-extra-tag">
                                <CalendarClock size={10} aria-hidden="true" />
                                Extraordinário
                              </span>
                            )}
                          </div>
                          <span className="mono sched-blueprint-day__clock">
                            {dayInfo ? `${dayInfo.startTime}–${dayInfo.endTime}` : '--:--'}
                          </span>
                        </div>

                        <div className="sched-blueprint-day__meta">
                          <span className="mono">
                            {daySlots.length} aulas ({dayInfo?.lessonDurationMinutes ?? defaultDur}m)
                          </span>
                          {breaks.length > 0 ? (
                            <span className="sched-blueprint-day__breaks mono">
                              <Coffee size={11} aria-hidden="true" />
                              {breaks
                                .map((b) => `${b.label} ${b.startTime}–${b.endTime}`)
                                .join(' · ')}
                            </span>
                          ) : (
                            <span className="muted-text">Sem intervalo</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="sched-blueprint-foot">
                  <div className="sched-blueprint-foot__info">
                    <Layers size={14} aria-hidden="true" />
                    <span>
                      <strong className="mono">{scheduleData.subjects.length}</strong> disciplinas ·{' '}
                      <strong className="mono">{totalRequiredLessons}</strong> aulas previstas
                    </span>
                  </div>
                  <button
                    type="button"
                    className="auth-link-btn"
                    onClick={() => setActiveTab('subjects')}
                  >
                    Ver disciplinas <ArrowRight size={12} style={{ verticalAlign: 'middle' }} />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* =================================================================
               GRADE GERADA (Quadro Semanal Interativo + Ações no cabeçalho)
               ================================================================= */
            <>
              <div className="sched-grid-header">
                <div className="sched-grid-header__left">
                  <span className="eyebrow">Grade semanal ativa</span>
                  <div className="sched-grid-header__title-row">
                    <h2 className="page-card__title">{scheduleData.classGroupName}</h2>
                    {validation.violations.length === 0 ? (
                      <StatusBadge variant={isDirty ? 'warning' : 'success'} dot>
                        {isDirty ? 'Alterações não salvas' : 'Sem conflitos'}
                      </StatusBadge>
                    ) : (
                      <StatusBadge variant="danger" dot>
                        {validation.violations.length} conflito(s)
                      </StatusBadge>
                    )}
                  </div>
                </div>

                <div className="inline-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    className="btn-sm"
                    onClick={() =>
                      void exportClassSchedulesPdf({
                        schoolName,
                        items: [
                          {
                            schedule: { ...scheduleData, entries: draftEntries },
                            groupDetail: selectedClassGroup,
                          },
                        ],
                      })
                    }
                    disabled={generating || saving}
                  >
                    <FileDown size={13} />
                    Baixar PDF
                  </Button>

                  {canManage && isDirty && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        className="btn-sm"
                        onClick={handleDiscardEdits}
                        disabled={saving || generating}
                      >
                        <RotateCcw size={13} />
                        Descartar edições
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        className="btn-sm"
                        onClick={() => void handleSaveManual()}
                        isLoading={saving}
                        disabled={generating || validation.violations.length > 0}
                      >
                        <Save size={13} />
                        Salvar alterações
                      </Button>
                    </>
                  )}

                  {canManage && (
                    <Button
                      type="button"
                      variant={isDirty ? 'secondary' : 'primary'}
                      className="btn-sm"
                      onClick={() => setConfirmRegenerateOpen(true)}
                      disabled={generating || saving}
                    >
                      <RefreshCw size={13} />
                      Gerar nova grade
                    </Button>
                  )}
                </div>
              </div>

              <div className="sched-grid-scroll swiss-reveal">
                <div
                  className="sched-grid"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, scheduleData.schoolDays.length)}, minmax(168px, 1fr))`,
                  }}
                >
                  {scheduleData.schoolDays.map((day) => {
                    const daySlots = slotsByDay.get(day) ?? [];
                    const dayInfo = dayScheduleByDay.get(day);
                    const isExtraordinary = Boolean(dayInfo?.isExtraordinary);
                    const isExtendedDay =
                      isExtraordinary &&
                      dayInfo?.startTime === defaultStart &&
                      Boolean(dayInfo?.endTime && dayInfo.endTime > defaultEnd);

                    return (
                      <div
                        key={day}
                        className={`sched-col ${isExtraordinary ? 'is-extraordinary' : ''}`}
                      >
                        <div className="sched-col__head">
                          <div className="sched-col__head-top">
                            <span className="sched-col__day">{DAY_SHORT[day] ?? `Dia ${day}`}</span>
                            {isExtraordinary && (
                              <span className="sched-extra-tag">
                                {isExtendedDay ? 'Turno estendido' : 'Extraordinário'}
                              </span>
                            )}
                          </div>
                          <div className="sched-col__head-sub mono">
                            <span>
                              {dayInfo
                                ? `${dayInfo.startTime}–${dayInfo.endTime}`
                                : daySlots.length > 0
                                  ? `${daySlots[0].startTime}–${daySlots[daySlots.length - 1].endTime}`
                                  : '--:--'}
                            </span>
                            <span>{dayInfo ? `${dayInfo.lessonDurationMinutes}m` : ''}</span>
                          </div>
                        </div>

                        <div className="sched-col__body">
                          {daySlots.map((slot, idx) => {
                            const sk = slotKey(slot.dayOfWeek, slot.periodIndex);
                            const entry = entryBySlot.get(sk);
                            const isConflict = validation.violatingKeys.has(sk);
                            const isDragging = draggedKey === sk;
                            const isDragOver = dragOverKey === sk && draggedKey !== sk;
                            const hoverState = isDragOver ? dragHoverPreview : null;
                            const nextSlot = daySlots[idx + 1];
                            const breakAfter = getBreakInfoAfterSlot(slot, nextSlot);

                            const cellClasses = [
                              'sched-cell',
                              entry ? 'is-filled' : 'is-empty',
                              entry ? getSubjectPastelClass(entry.subjectId, subjectColorIndexMap) : '',
                              !canManage && entry && currentUserId && entry.teacherUserId === currentUserId
                                ? 'sched-cell--teacher-own'
                                : '',
                              canManage ? 'is-interactive' : '',
                              canManage && entry ? 'is-draggable' : '',
                              isConflict ? 'is-conflict' : '',
                              isDragging ? 'is-dragging' : '',
                              isDragOver && !hoverState?.isConflict ? 'is-drop-valid' : '',
                              isDragOver && hoverState?.isConflict ? 'is-drop-conflict' : '',
                            ]
                              .filter(Boolean)
                              .join(' ');

                            return (
                              <Fragment key={sk}>
                                <div
                                  className={cellClasses}
                                  data-slot-key={sk}
                                  onPointerDown={(e) =>
                                    handleCellPointerDown(e, slot, entry, isConflict)
                                  }
                                  onClick={() => openSlotEditor(slot)}
                                  role={canManage ? 'button' : undefined}
                                  tabIndex={canManage ? 0 : undefined}
                                  onKeyDown={(e) => {
                                    if (canManage && (e.key === 'Enter' || e.key === ' ')) {
                                      e.preventDefault();
                                      openSlotEditor(slot);
                                    }
                                  }}
                                >
                                  <div className="sched-cell__top">
                                    <span className="sched-cell__time mono">
                                      {slot.startTime}–{slot.endTime}
                                      {isExtendedDay && slot.startTime >= defaultEnd && (
                                        <span className="sched-extra-slot-tag">EXTRA</span>
                                      )}
                                    </span>
                                    {canManage && entry && (
                                      <GripVertical
                                        size={13}
                                        className="sched-cell__grip"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </div>

                                  {entry ? (
                                    <>
                                      <strong className="sched-cell__subject" title={entry.subjectName}>
                                        {entry.subjectName}
                                      </strong>
                                      <span className="sched-cell__teacher" title={entry.teacherName}>
                                        {entry.teacherName}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="sched-cell__empty">
                                      {draggedKey ? 'Soltar aqui' : 'Horário vago'}
                                    </span>
                                  )}

                                  {isDragOver && hoverState && (
                                    <span
                                      className={`sched-drop-tag ${hoverState.isConflict ? 'is-conflict' : 'is-valid'}`}
                                    >
                                      {hoverState.isConflict
                                        ? hoverState.shortReason
                                        : hoverState.actionLabel}
                                    </span>
                                  )}
                                </div>

                                {breakAfter && (
                                  <div className="sched-break">
                                    <span className="sched-break__label">
                                      <Coffee size={11} aria-hidden="true" />
                                      {breakAfter.label}
                                    </span>
                                    <span className="sched-break__time mono">
                                      {breakAfter.startTime}
                                      {breakAfter.endTime ? `–${breakAfter.endTime}` : ''}
                                    </span>
                                  </div>
                                )}
                              </Fragment>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="sched-frame__footer">
                <span className="muted-text" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={13} aria-hidden="true" />
                  {canManage
                    ? 'Arraste uma aula sobre outra para inverter posições · Clique em qualquer horário para editar'
                    : 'Grade horária validada sem conflitos'}
                </span>
                {scheduleData.schedule && (
                  <span className="muted-text mono">
                    Gerada por {scheduleData.schedule.generatedByName}
                    {scheduleData.schedule.solveTimeMs > 0
                      ? ` · ${scheduleData.schedule.solveTimeMs} ms`
                      : ''}
                  </span>
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        /* Aba Disciplinas (Padrão Accordion do app) */
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Matriz curricular da turma</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                {scheduleData?.classGroupName} — disciplinas e professores
              </h2>
            </div>
            <span className="muted-text mono">
              {draftEntries.length}/{totalRequiredLessons} aulas alocadas
            </span>
          </div>

          {!scheduleData || scheduleData.subjects.length === 0 ? (
            <div className="empty-state">
              <strong>Nenhuma matéria vinculada a esta turma</strong>
            </div>
          ) : (
            <div className="swiss-accordion">
              {scheduleData.subjects.map((sub) => {
                const allocated = subjectAllocationStats.get(sub.subjectId) ?? [];
                const teacherNames = Array.from(new Set(allocated.map((a) => a.teacherName)));
                const diff = allocated.length - sub.weeklyLessons;
                const badgeVariant = diff === 0 ? 'success' : diff < 0 ? 'warning' : 'danger';
                const badgeLabel =
                  diff === 0
                    ? 'Completa'
                    : diff < 0
                      ? `Falta(m) ${Math.abs(diff)}`
                      : `+${diff}`;

                return (
                  <AccordionItem
                    key={sub.subjectId}
                    id={sub.subjectId}
                    isOpen={accordion.isOpen(sub.subjectId)}
                    onToggle={accordion.toggle}
                    leading={<span className="code-badge">{sub.subjectCode}</span>}
                    title={sub.subjectName}
                    subtitle={
                      teacherNames.length > 0
                        ? teacherNames.join(', ')
                        : `${sub.candidateTeachers.length} professor(es) habilitado(s)`
                    }
                    trailing={
                      <>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {allocated.length}/{sub.weeklyLessons}
                        </span>
                        <StatusBadge variant={badgeVariant}>{badgeLabel}</StatusBadge>
                      </>
                    }
                  >
                    <div className="swiss-accordion__meta-grid">
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Horários alocados</span>
                        {allocated.length === 0 ? (
                          <span className="muted-text">Nenhuma aula alocada ainda.</span>
                        ) : (
                          <div className="tag-list" style={{ marginTop: 4 }}>
                            {[...allocated]
                              .sort(
                                (a, b) =>
                                  a.dayOfWeek - b.dayOfWeek || a.periodIndex - b.periodIndex,
                              )
                              .map((a) => (
                                <span key={slotKey(a.dayOfWeek, a.periodIndex)} className="tag-chip mono">
                                  {DAY_SHORT[a.dayOfWeek]} {a.startTime}–{a.endTime}
                                </span>
                              ))}
                          </div>
                        )}
                      </div>

                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Professores vinculados</span>
                        {sub.candidateTeachers.length === 0 ? (
                          <span className="swiss-badge swiss-badge--danger" style={{ width: 'fit-content', marginTop: 4 }}>
                            Sem professor vinculado
                          </span>
                        ) : (
                          <div className="audit-list" style={{ marginTop: 4 }}>
                            {sub.candidateTeachers.map((t) => {
                              const blockedCount = (scheduleData.blockedTeacherSlots ?? []).filter(
                                (b) => b.teacherUserId === t.teacherUserId,
                              ).length;
                              const freeCount = Math.max(0, scheduleData.slots.length - blockedCount);
                              return (
                                <div key={t.teacherUserId} className="audit-item">
                                  <span>{t.fullName}</span>
                                  <span className="mono muted-text">
                                    {freeCount}/{scheduleData.slots.length} horários livres
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </AccordionItem>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Card Sólido Flutuante durante o arraste (100% opaco e integral, sem fantasma) */}
      {dragState && (
        <div
          className={`sched-drag-floating ${getSubjectPastelClass(
            dragState.entry.subjectId,
            subjectColorIndexMap,
          )} ${dragState.isConflict ? 'is-conflict' : ''}`}
          style={{
            width: dragState.width,
            height: dragState.height,
            transform: `translate3d(${dragState.x}px, ${dragState.y}px, 0)`,
          }}
          aria-hidden="true"
        >
          <div className="sched-cell__top">
            <span className="sched-cell__time mono">
              {dragState.slot.startTime}–{dragState.slot.endTime}
            </span>
            <GripVertical size={13} className="sched-drag-floating__grip" />
          </div>
          <strong className="sched-cell__subject">{dragState.entry.subjectName}</strong>
          <span className="sched-cell__teacher">{dragState.entry.teacherName}</span>
        </div>
      )}

      {/* Modal 3-Zonas: Confirmação para descartar grade anterior */}
      {confirmRegenerateOpen && scheduleData && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="regen-modal-title"
          onClick={() => !generating && setConfirmRegenerateOpen(false)}
        >
          <div className="swiss-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Substituição de grade</span>
                <h2 id="regen-modal-title" className="swiss-modal__title">
                  Gerar nova grade para {scheduleData.classGroupName}?
                </h2>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setConfirmRegenerateOpen(false)}
                disabled={generating}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <Alert variant="error">
                <strong>Atenção:</strong> a grade anterior (incluindo ajustes manuais) será descartada
                assim que a nova grade válida for gerada.
              </Alert>
              <p className="muted-text" style={{ margin: 0, lineHeight: 1.5 }}>
                Se não houver combinação possível sem conflitos, a grade anterior permanece preservada.
              </p>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setConfirmRegenerateOpen(false)}
                disabled={generating}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                className="btn-sm"
                onClick={() => void handleGenerate(true)}
                isLoading={generating}
              >
                <RefreshCw size={13} />
                Descartar e gerar nova
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3-Zonas: Edição de Horário Individual */}
      {editingSlot && scheduleData && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-edit-title"
          onClick={() => setEditingSlot(null)}
        >
          <div className="swiss-modal" onClick={(e) => e.stopPropagation()}>
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Edição de horário</span>
                <h2 id="slot-edit-title" className="swiss-modal__title">
                  {DAY_FULL[editingSlot.dayOfWeek] ?? `Dia ${editingSlot.dayOfWeek}`} ·{' '}
                  <span className="mono">{editingSlot.startTime}–{editingSlot.endTime}</span>
                </h2>
                <p className="swiss-modal__subtitle">{scheduleData.classGroupName}</p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setEditingSlot(null)}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <div className="ui-field">
                <label htmlFor="modal-subject-select" className="ui-label">
                  Disciplina
                </label>
                <select
                  id="modal-subject-select"
                  className="ui-input"
                  value={modalSubjectId}
                  onChange={(e) => {
                    setModalSwapTarget('');
                    handleModalSubjectChange(e.target.value);
                  }}
                >
                  {scheduleData.subjects.map((sub) => {
                    const count = subjectAllocationStats.get(sub.subjectId)?.length ?? 0;
                    return (
                      <option key={sub.subjectId} value={sub.subjectId}>
                        {sub.subjectName} ({sub.subjectCode}) — {count}/{sub.weeklyLessons}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="ui-field">
                <span className="ui-label">Professor</span>
                {!activeModalSubject || activeModalSubject.candidateTeachers.length === 0 ? (
                  <Alert variant="error">Esta disciplina não possui professores ativos vinculados.</Alert>
                ) : (
                  <div className="swiss-teacher-picker">
                    {activeModalSubject.candidateTeachers.map((t) => {
                      const blocks =
                        blockedByTeacherSlot.get(
                          `${t.teacherUserId}:${editingSlot.dayOfWeek}:${editingSlot.periodIndex}`,
                        ) ?? [];
                      const isBlocked = blocks.length > 0;
                      const isSelected = modalTeacherId === t.teacherUserId && !modalSwapTarget;

                      return (
                        <button
                          key={t.teacherUserId}
                          type="button"
                          className={`swiss-teacher-option ${isSelected ? 'is-selected' : ''} ${isBlocked ? 'is-blocked' : ''}`}
                          onClick={() => {
                            setModalSwapTarget('');
                            setModalTeacherId(t.teacherUserId);
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' }}>
                            <strong style={{ fontSize: 13 }}>{t.fullName}</strong>
                            {isBlocked && (
                              <span style={{ fontSize: 11.5, color: 'var(--status-danger-text)' }}>
                                {blocks.map((b) => b.reason).join(' · ')}
                              </span>
                            )}
                          </div>
                          <StatusBadge variant={isBlocked ? 'danger' : 'success'} dot>
                            {isBlocked ? 'Indisponível' : 'Livre'}
                          </StatusBadge>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!modalSwapTarget && modalPreviewCheck.exceedsConsecutive && (
                <Alert variant="error">
                  Alocar <strong>{activeModalSubject?.subjectName}</strong> aqui criará 3 aulas seguidas da
                  mesma matéria.
                </Alert>
              )}

              {!modalSwapTarget && modalPreviewCheck.blockedReasons.length > 0 && (
                <Alert variant="error">
                  Professor indisponível: {modalPreviewCheck.blockedReasons.join(' · ')}.
                </Alert>
              )}

              <div className="sub-panel">
                <div className="sub-panel__head">
                  <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <ArrowLeftRight size={12} /> Trocar com outro horário
                  </span>
                </div>
                <select
                  className="ui-input"
                  value={modalSwapTarget}
                  onChange={(e) => setModalSwapTarget(e.target.value)}
                >
                  <option value="">Não trocar — aplicar disciplina e professor acima</option>
                  {scheduleData.slots
                    .filter(
                      (sl) =>
                        !(sl.dayOfWeek === editingSlot.dayOfWeek && sl.periodIndex === editingSlot.periodIndex),
                    )
                    .map((sl) => {
                      const k = slotKey(sl.dayOfWeek, sl.periodIndex);
                      const targetEntry = entryBySlot.get(k);
                      return (
                        <option key={k} value={k}>
                          {DAY_SHORT[sl.dayOfWeek]} {sl.startTime}–{sl.endTime} —{' '}
                          {targetEntry ? `${targetEntry.subjectName}` : 'Vago'}
                        </option>
                      );
                    })}
                </select>
              </div>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <div>
                {entryBySlot.has(slotKey(editingSlot.dayOfWeek, editingSlot.periodIndex)) && (
                  <Button type="button" variant="secondary" className="btn-sm" onClick={handleClearSlot}>
                    <Trash2 size={13} />
                    Limpar
                  </Button>
                )}
              </div>

              <div className="inline-actions">
                <Button
                  type="button"
                  variant="secondary"
                  className="btn-sm"
                  onClick={() => setEditingSlot(null)}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  className="btn-sm"
                  onClick={handleApplySlotEdit}
                  disabled={
                    !modalSwapTarget &&
                    (!modalSubjectId ||
                      !modalTeacherId ||
                      modalPreviewCheck.exceedsConsecutive ||
                      modalPreviewCheck.blockedReasons.length > 0)
                  }
                >
                  {modalSwapTarget ? 'Trocar horários' : 'Aplicar'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
