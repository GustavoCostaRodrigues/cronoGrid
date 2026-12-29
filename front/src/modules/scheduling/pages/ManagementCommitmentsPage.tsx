import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Clock, Search, X, XCircle } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  SegmentedControl,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type { TeacherChangeRequest, TeacherCommitment } from '@/modules/identity/types/auth.types';
import {
  ChangeRequestDiff,
  formatDaysShort,
  getRequestTypeLabel,
} from '@/modules/scheduling/components/ChangeRequestDiff';

interface ManagementCommitmentsPageProps {
  token: string;
}

type ManagerTab = 'requests' | 'commitments';
type RequestFilter = 'PENDING' | 'ALL';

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

export function ManagementCommitmentsPage({ token }: ManagementCommitmentsPageProps) {
  const [activeTab, setActiveTab] = useState<ManagerTab>('requests');
  const [requestFilter, setRequestFilter] = useState<RequestFilter>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');

  const [requests, setRequests] = useState<TeacherChangeRequest[]>([]);
  const [commitments, setCommitments] = useState<TeacherCommitment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Modal de revisão (Aprovar / Reprovar)
  const [reviewTarget, setReviewTarget] = useState<{
    request: TeacherChangeRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const reqAccordion = useAccordionState(false);
  const teacherAccordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rList, cList] = await Promise.all([
        authApi.listChangeRequests(token),
        authApi.listCommitments(token),
      ]);
      setRequests(rList);
      setCommitments(cList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar impedimentos e solicitações.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'PENDING'),
    [requests],
  );

  const visibleRequests = useMemo(
    () => (requestFilter === 'PENDING' ? pendingRequests : requests),
    [requestFilter, pendingRequests, requests],
  );

  const commitmentsByTeacher = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, { teacherId: string; teacherName: string; items: TeacherCommitment[] }>();

    for (const c of commitments) {
      if (q && !c.teacherName.toLowerCase().includes(q) && !c.title.toLowerCase().includes(q)) {
        continue;
      }
      const existing = map.get(c.teacherUserId);
      if (existing) {
        existing.items.push(c);
      } else {
        map.set(c.teacherUserId, {
          teacherId: c.teacherUserId,
          teacherName: c.teacherName,
          items: [c],
        });
      }
    }

    return Array.from(map.values()).sort((a, b) =>
      a.teacherName.localeCompare(b.teacherName, 'pt-BR'),
    );
  }, [commitments, searchQuery]);

  const uniqueTeachersCount = useMemo(
    () => new Set(commitments.map((c) => c.teacherUserId)).size,
    [commitments],
  );

  async function handleConfirmReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;

    const trimmedNotes = reviewNotes.trim();
    if (reviewTarget.decision === 'REJECTED' && trimmedNotes.length < 3) {
      setError('Informe uma justificativa clara ao reprovar a solicitação.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.reviewChangeRequest(
        token,
        reviewTarget.request.id,
        reviewTarget.decision,
        trimmedNotes || null,
      );
      setReviewTarget(null);
      setReviewNotes('');
      setSuccess(
        reviewTarget.decision === 'APPROVED'
          ? 'Solicitação aprovada e aplicada com sucesso.'
          : 'Solicitação reprovada com justificativa registrada.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao registrar decisão.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack">
      {/* Barra de comando estruturada */}
      <section className="sched-command-strip" aria-label="Indicadores de impedimentos e aprovações">
        <div className="sched-command-cell">
          <span className="eyebrow">Solicitações pendentes</span>
          <strong className="sched-command-val mono">{pendingRequests.length}</strong>
          <span className="sched-command-sub">Aguardando decisão da gestão</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Impedimentos ativos</span>
          <strong className="sched-command-val mono">{commitments.length}</strong>
          <span className="sched-command-sub">Considerados na geração automática</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Professores com bloqueios</span>
          <strong className="sched-command-val mono">{uniqueTeachersCount}</strong>
          <span className="sched-command-sub">Docentes ativos com impedimentos</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell sched-command-cell--view">
          <span className="eyebrow">Visualização</span>
          <SegmentedControl<ManagerTab>
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'requests', label: `Solicitações (${pendingRequests.length})` },
              { value: 'commitments', label: `Impedimentos (${commitments.length})` },
            ]}
          />
        </div>
      </section>

      {success && <Alert variant="success">{success}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}

      {activeTab === 'requests' ? (
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Fila de aprovação</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                Solicitações de alteração de professores
              </h2>
              <p className="page-card__sub">
                Aprovações aplicam automaticamente os novos dados de impedimentos ou matérias.
              </p>
            </div>

            <SegmentedControl<RequestFilter>
              value={requestFilter}
              onChange={setRequestFilter}
              options={[
                { value: 'PENDING', label: `Pendentes (${pendingRequests.length})` },
                { value: 'ALL', label: `Todas (${requests.length})` },
              ]}
            />
          </div>

          {loading ? (
            <AccordionSkeleton rows={4} />
          ) : visibleRequests.length === 0 ? (
            <div className="empty-state">
              <ClipboardCheck size={26} strokeWidth={1.6} />
              <strong>
                {requestFilter === 'PENDING'
                  ? 'Nenhuma solicitação pendente'
                  : 'Nenhuma solicitação registrada'}
              </strong>
              <span className="muted-text">
                Quando um professor solicitar edição de impedimentos ou matérias, a análise aparecerá aqui.
              </span>
            </div>
          ) : (
            <div className="swiss-accordion">
              {visibleRequests.map((req) => {
                const badgeVariant =
                  req.status === 'APPROVED'
                    ? 'success'
                    : req.status === 'REJECTED'
                      ? 'danger'
                      : 'warning';
                const badgeLabel =
                  req.status === 'APPROVED'
                    ? 'Aprovada'
                    : req.status === 'REJECTED'
                      ? 'Reprovada'
                      : 'Pendente';

                return (
                  <AccordionItem
                    key={req.id}
                    id={req.id}
                    isOpen={reqAccordion.isOpen(req.id)}
                    onToggle={reqAccordion.toggle}
                    title={req.teacherName}
                    subtitle={`${getRequestTypeLabel(req.requestType)} · ${formatDate(req.createdAt)}`}
                    trailing={
                      <StatusBadge variant={badgeVariant} dot>
                        {badgeLabel}
                      </StatusBadge>
                    }
                  >
                    <ChangeRequestDiff req={req} />

                    {req.teacherNotes && (
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Observação do professor</span>
                        <span className="swiss-accordion__meta-value">{req.teacherNotes}</span>
                      </div>
                    )}

                    {req.status === 'PENDING' ? (
                      <div className="swiss-accordion__footer">
                        <span className="muted-text">
                          Revise os dados acima antes de aprovar ou reprovar com justificativa.
                        </span>
                        <div className="inline-actions">
                          <Button
                            type="button"
                            variant="danger"
                            className="btn-sm"
                            onClick={() => {
                              setReviewTarget({ request: req, decision: 'REJECTED' });
                              setReviewNotes('');
                              setError(null);
                            }}
                          >
                            <XCircle size={13} />
                            Reprovar
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            className="btn-sm"
                            onClick={() => {
                              setReviewTarget({ request: req, decision: 'APPROVED' });
                              setReviewNotes('');
                              setError(null);
                            }}
                          >
                            <CheckCircle2 size={13} />
                            Aprovar alteração
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="sub-panel">
                        <span className="eyebrow">
                          Analisada por {req.reviewedByName ?? 'Gestão'}{' '}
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
          )}
        </section>
      ) : (
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Consulta institucional</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                Impedimentos cadastrados pelos professores
              </h2>
              <p className="page-card__sub">
                Motivo, dias e horários bloqueados considerados na geração das grades.
              </p>
            </div>

            <div style={{ minWidth: 260 }}>
              <InputField
                id="search-commitments"
                label=""
                placeholder="Filtrar por professor ou motivo..."
                leftIcon={<Search size={14} />}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {loading ? (
            <AccordionSkeleton rows={5} />
          ) : commitmentsByTeacher.length === 0 ? (
            <div className="empty-state">
              <Clock size={26} strokeWidth={1.6} />
              <strong>Nenhum impedimento encontrado</strong>
              <span className="muted-text">
                {searchQuery
                  ? 'Nenhum registro corresponde ao filtro informado.'
                  : 'Nenhum professor cadastrou impedimentos ainda.'}
              </span>
            </div>
          ) : (
            <div className="swiss-accordion">
              {commitmentsByTeacher.map((group) => (
                <AccordionItem
                  key={group.teacherId}
                  id={group.teacherId}
                  isOpen={teacherAccordion.isOpen(group.teacherId)}
                  onToggle={teacherAccordion.toggle}
                  title={group.teacherName}
                  subtitle={`${group.items.length} impedimento(s) ativo(s)`}
                  trailing={
                    <span className="code-badge">{group.items.length} bloqueio(s)</span>
                  }
                >
                  <div className="audit-list">
                    {group.items.map((item) => (
                      <div key={item.id} className="audit-item">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: 13 }}>{item.title}</strong>
                          <span className="muted-text mono">{formatDaysShort(item.daysOfWeek)}</span>
                        </div>
                        <div className="inline-actions">
                          <span className="code-badge">
                            {item.startTime}–{item.endTime}
                          </span>
                          {item.hasPendingRequest && (
                            <StatusBadge variant="warning">Alteração pendente</StatusBadge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </AccordionItem>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Modal 3-Zonas: Aprovar / Reprovar Solicitação */}
      {reviewTarget && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
          onClick={() => !submitting && setReviewTarget(null)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleConfirmReview}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">
                  {reviewTarget.decision === 'APPROVED'
                    ? 'Aprovação de solicitação'
                    : 'Reprovação justificada'}
                </span>
                <h2 id="review-modal-title" className="swiss-modal__title">
                  {reviewTarget.decision === 'APPROVED' ? 'Aprovar' : 'Reprovar'} solicitação de{' '}
                  {reviewTarget.request.teacherName}?
                </h2>
                <p className="swiss-modal__subtitle">
                  {getRequestTypeLabel(reviewTarget.request.requestType)}
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setReviewTarget(null)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              <div className="sub-panel">
                <ChangeRequestDiff req={reviewTarget.request} />
              </div>

              <InputField
                id="review-notes"
                label={
                  reviewTarget.decision === 'REJECTED'
                    ? 'Justificativa da reprovação (obrigatória)'
                    : 'Observação da aprovação (opcional)'
                }
                placeholder={
                  reviewTarget.decision === 'REJECTED'
                    ? 'Explique ao professor o motivo da recusa...'
                    : 'Ex.: Aprovado conforme alinhamento de turno'
                }
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                required={reviewTarget.decision === 'REJECTED'}
              />
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setReviewTarget(null)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={reviewTarget.decision === 'APPROVED' ? 'primary' : 'danger'}
                className="btn-sm"
                isLoading={submitting}
              >
                {reviewTarget.decision === 'APPROVED' ? 'Confirmar aprovação' : 'Confirmar reprovação'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
