import { Fragment } from 'react';
import { Coffee } from 'lucide-react';
import { SkeletonBlock } from '@/shared/components/SwissPrimitives';
import {
  buildSubjectColorIndexMap,
  getSubjectPastelClass,
} from '@/modules/scheduling/utils/subjectPastelPalette';
import type {
  ClassDayScheduleInfo,
  ClassGroupDetail,
  ClassScheduleResponse,
  ClassScheduleSlot,
  ScheduleEntry,
} from '@/modules/identity/types/auth.types';

const DAY_SHORT: Record<number, string> = {
  1: 'Segunda',
  2: 'Terça',
  3: 'Quarta',
  4: 'Quinta',
  5: 'Sexta',
  6: 'Sábado',
  7: 'Domingo',
};

interface TeacherClassCalendarProps {
  group: ClassGroupDetail;
  schedule: ClassScheduleResponse | null;
  loading: boolean;
  currentUserId: string;
  mode?: 'teacher' | 'full';
}

function buildDayInfoMap(
  group: ClassGroupDetail,
  schedule: ClassScheduleResponse,
): Map<number, ClassDayScheduleInfo> {
  const map = new Map<number, ClassDayScheduleInfo>();
  if (schedule.daySchedules && schedule.daySchedules.length > 0) {
    for (const ds of schedule.daySchedules) {
      map.set(ds.dayOfWeek, ds);
    }
    return map;
  }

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
  return map;
}

function getBreakInfoAfterSlot(
  slot: ClassScheduleSlot,
  nextSlot: ClassScheduleSlot | undefined,
  dayInfo: ClassDayScheduleInfo | undefined,
) {
  if (!slot.hasBreakAfter) return null;
  if (slot.breakAfterStartTime && slot.breakAfterEndTime) {
    return {
      label: slot.breakAfterLabel || 'Intervalo',
      startTime: slot.breakAfterStartTime,
      endTime: slot.breakAfterEndTime,
    };
  }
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

export function TeacherClassCalendar({
  group,
  schedule,
  loading,
  currentUserId,
  mode = 'teacher',
}: TeacherClassCalendarProps) {
  if (loading || !schedule) {
    return (
      <div className="sched-frame">
        <div style={{ padding: 14 }}>
          <div className="sched-skeleton">
            {Array.from({ length: 5 }).map((_, col) => (
              <div key={col} className="sched-skeleton__col">
                <SkeletonBlock width="100%" height={38} />
                {Array.from({ length: 4 }).map((__, r) => (
                  <SkeletonBlock key={r} width="100%" height={60} subtle={r % 2 === 1} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const dayInfoMap = buildDayInfoMap(group, schedule);
  const defaultStart = schedule.defaultStartTime ?? group.defaultStartTime;
  const defaultEnd = schedule.defaultEndTime ?? group.defaultEndTime;

  const isTeacherOnly = mode === 'teacher';

  const subjectColorIndexMap = buildSubjectColorIndexMap([
    ...schedule.subjects.map((s) => ({ subjectId: s.subjectId, subjectName: s.subjectName })),
    ...schedule.entries.map((e) => ({ subjectId: e.subjectId, subjectName: e.subjectName })),
  ]);

  const visibleEntryBySlot = new Map<string, ScheduleEntry>();
  for (const e of schedule.entries) {
    if (!isTeacherOnly || e.teacherUserId === currentUserId) {
      visibleEntryBySlot.set(`${e.dayOfWeek}:${e.periodIndex}`, e);
    }
  }

  const slotsByDay = new Map<number, ClassScheduleSlot[]>();
  for (const sl of schedule.slots) {
    const list = slotsByDay.get(sl.dayOfWeek) ?? [];
    list.push(sl);
    slotsByDay.set(sl.dayOfWeek, list);
  }
  for (const list of slotsByDay.values()) {
    list.sort((a, b) => a.periodIndex - b.periodIndex);
  }

  return (
    <div className="sched-frame">
      <div className="sched-grid-scroll">
        <div
          className="sched-grid"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, schedule.schoolDays.length)}, minmax(156px, 1fr))`,
          }}
        >
          {schedule.schoolDays.map((day) => {
            const daySlots = slotsByDay.get(day) ?? [];
            const dayInfo = dayInfoMap.get(day);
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
                    const sk = `${slot.dayOfWeek}:${slot.periodIndex}`;
                    const entry = visibleEntryBySlot.get(sk);
                    const breakAfter = getBreakInfoAfterSlot(slot, daySlots[idx + 1], dayInfo);

                    const pastelClass = entry
                      ? getSubjectPastelClass(entry.subjectId, subjectColorIndexMap)
                      : '';

                    return (
                      <Fragment key={sk}>
                        <div
                          className={`sched-cell ${
                            entry
                              ? `${pastelClass} is-filled${isTeacherOnly ? ' sched-cell--teacher-own' : ''}`
                              : 'is-empty'
                          }`}
                        >
                          <div className="sched-cell__top">
                            <span className="sched-cell__time mono">
                              {slot.startTime}–{slot.endTime}
                              {isExtendedDay && slot.startTime >= defaultEnd && (
                                <span className="sched-extra-slot-tag">EXTRA</span>
                              )}
                            </span>
                            {entry && <span className="code-badge">{entry.subjectCode}</span>}
                          </div>

                          {entry ? (
                            <>
                              <strong className="sched-cell__subject" title={entry.subjectName}>
                                {entry.subjectName}
                              </strong>
                              {!isTeacherOnly && (
                                <span className="sched-cell__teacher" title={entry.teacherName}>
                                  {entry.teacherName}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="sched-cell__empty mono">—</span>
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
        <span className="muted-text">
          {schedule.hasSchedule
            ? isTeacherOnly
              ? visibleEntryBySlot.size > 0
                ? `Você possui ${visibleEntryBySlot.size} aula(s) semanal(is) nesta turma`
                : 'Você não possui aulas alocadas nesta turma no momento'
              : `${visibleEntryBySlot.size} aula(s) alocada(s) na grade semanal desta turma`
            : 'Grade horária desta turma ainda não foi gerada — exibindo horários e intervalos previstos'}
        </span>
      </div>
    </div>
  );
}
