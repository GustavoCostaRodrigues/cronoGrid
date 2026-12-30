import type { TeacherChangeRequest } from '@/modules/identity/types/auth.types';

const DAY_LABELS: Record<number, string> = {
  1: 'Seg',
  2: 'Ter',
  3: 'Qua',
  4: 'Qui',
  5: 'Sex',
  6: 'Sáb',
};

export function formatDaysShort(days?: number[]): string {
  if (!days || days.length === 0) return '—';
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => DAY_LABELS[d] ?? `D${d}`)
    .join(' · ');
}

export function getRequestTypeLabel(type: string): string {
  switch (type) {
    case 'COMMITMENT_UPDATE':
      return 'Alteração de compromisso';
    case 'COMMITMENT_DELETE':
      return 'Remoção de compromisso';
    case 'SUBJECTS_UPDATE':
      return 'Alteração de matérias';
    default:
      return type;
  }
}

export function getRequestTypeShortTag(type: string): string {
  switch (type) {
    case 'COMMITMENT_UPDATE':
      return 'Compromisso';
    case 'COMMITMENT_DELETE':
      return 'Remoção';
    case 'SUBJECTS_UPDATE':
      return 'Matérias';
    default:
      return type;
  }
}

export function ChangeRequestDiff({ req }: { req: TeacherChangeRequest }) {
  if (req.requestType === 'SUBJECTS_UPDATE') {
    const currentSubs = req.currentData.subjects ?? [];
    const proposedSubs = req.proposedData.subjects ?? [];
    return (
      <div className="swiss-accordion__meta-grid">
        <div className="swiss-accordion__meta-block">
          <span className="eyebrow">Matérias atuais</span>
          <div className="tag-list" style={{ marginTop: 4 }}>
            {currentSubs.length === 0 ? (
              <span className="muted-text">Nenhuma</span>
            ) : (
              currentSubs.map((s) => (
                <span key={s.id} className="tag-chip">
                  <strong className="mono">{s.code}</strong> {s.name}
                </span>
              ))
            )}
          </div>
        </div>
        <div className="swiss-accordion__meta-block">
          <span className="eyebrow">Matérias solicitadas</span>
          <div className="tag-list" style={{ marginTop: 4 }}>
            {proposedSubs.length === 0 ? (
              <span className="muted-text">Nenhuma</span>
            ) : (
              proposedSubs.map((s) => (
                <span key={s.id} className="tag-chip">
                  <strong className="mono">{s.code}</strong> {s.name}
                </span>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  if (req.requestType === 'COMMITMENT_DELETE') {
    return (
      <div className="swiss-accordion__meta-grid">
        <div className="swiss-accordion__meta-block">
          <span className="eyebrow">Compromisso a remover</span>
          <span className="swiss-accordion__meta-value" style={{ fontWeight: 600 }}>
            {req.currentData.title ?? '—'}
          </span>
        </div>
        <div className="swiss-accordion__meta-block">
          <span className="eyebrow">Dias e horário</span>
          <span className="swiss-accordion__meta-value mono">
            {formatDaysShort(req.currentData.daysOfWeek)} · {req.currentData.startTime ?? '--:--'}–
            {req.currentData.endTime ?? '--:--'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="swiss-accordion__meta-grid">
      <div className="swiss-accordion__meta-block">
        <span className="eyebrow">Compromisso atual</span>
        <span className="swiss-accordion__meta-value" style={{ fontWeight: 600 }}>
          {req.currentData.title ?? '—'}
        </span>
        <span className="muted-text mono">
          {formatDaysShort(req.currentData.daysOfWeek)} · {req.currentData.startTime ?? '--:--'}–
          {req.currentData.endTime ?? '--:--'}
        </span>
      </div>

      <div className="swiss-accordion__meta-block">
        <span className="eyebrow">Novo compromisso solicitado</span>
        <span className="swiss-accordion__meta-value" style={{ fontWeight: 600 }}>
          {req.proposedData.title ?? '—'}
        </span>
        <span className="muted-text mono">
          {formatDaysShort(req.proposedData.daysOfWeek)} · {req.proposedData.startTime ?? '--:--'}–
          {req.proposedData.endTime ?? '--:--'}
        </span>
      </div>
    </div>
  );
}
