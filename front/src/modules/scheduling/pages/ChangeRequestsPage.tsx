import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Search, X, XCircle } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  PaginationBar,
  SegmentedControl,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type { TeacherChangeRequest } from '@/modules/identity/types/auth.types';
import {
  ChangeRequestDiff,
  getRequestTypeLabel,
  getRequestTypeShortTag,
} from '@/modules/scheduling/components/ChangeRequestDiff';

const PAGE_SIZE = 10;

interface ChangeRequestsPageProps {
  token: string;
}

type StatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL';
type TypeFilter = 'ALL' | 'COMMITMENTS' | 'SUBJECTS';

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

export function ChangeRequestsPage({ token }: ChangeRequestsPageProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [requests, setRequests] = useState<TeacherChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Modal de decisão (Aceitar / Recusar)
  const [reviewTarget, setReviewTarget] = useState<{
    request: TeacherChangeRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const accordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      setRequests(await authApi.listChangeRequests(token));
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao carregar solicitações dos professores.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of requests) {
      if (r.status === 'PENDING') pending++;
      else if (r.status === 'APPROVED') approved++;
      else if (r.status === 'REJECTED') rejected++;
    }
    return { pending, approved, rejected, total: requests.length };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((req) => {
      if (statusFilter !== 'ALL' && req.status !== statusFilter) return false;

      if (typeFilter === 'SUBJECTS' && req.requestType !== 'SUBJECTS_UPDATE') return false;
      if (
        typeFilter === 'COMMITMENTS' &&
        req.requestType !== 'COMMITMENT_UPDATE' &&
        req.requestType !== 'COMMITMENT_DELETE'
      ) {
        return false;
      }

      if (!q) return true;
      const hay = [
        req.teacherName,
        getRequestTypeLabel(req.requestType),
        req.currentData.title ?? '',
        req.proposedData.title ?? '',
        req.teacherNotes ?? '',
        ...(req.currentData.subjects ?? []).map((s) => `${s.name} ${s.code}`),
        ...(req.proposedData.subjects ?? []).map((s) => `${s.name} ${s.code}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [requests, statusFilter, typeFilter, searchQuery]);

  const paged = filteredRequests.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function openReviewModal(request: TeacherChangeRequest, decision: 'APPROVED' | 'REJECTED') {
    setReviewTarget({ request, decision });
    setReviewNotes('');
    setModalError(null);
  }

  async function handleConfirmReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;

    const trimmedNotes = reviewNotes.trim();
    if (reviewTarget.decision === 'REJECTED' && trimmedNotes.length < 3) {
      setModalError('Informe uma justificativa clara para recusar a solicitação (mínimo 3 caracteres).');
      return;
    }

    setSubmitting(true);
    setModalError(null);
    setError(null);
    setSuccess(null);
    try {
      await authApi.reviewChangeRequest(
        token,
        reviewTarget.request.id,
        reviewTarget.decision,
        trimmedNotes || null,
      );
      const wasApproved = reviewTarget.decision === 'APPROVED';
      const teacherName = reviewTarget.request.teacherName;
      setReviewTarget(null);
      setReviewNotes('');
      setSuccess(
        wasApproved
          ? `Solicitação de ${teacherName} aceita e aplicada automaticamente.`
          : `Solicitação de ${teacherName} recusada com justificativa registrada.`,
      );
      await loadData();
    } catch (err) {
      setModalError(
        err instanceof ApiClientError ? err.message : 'Erro ao registrar decisão.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack">
      {/* Barra de resumo e filtro de status */}
      <section className="sched-command-strip" aria-label="Resumo de solicitações">
        <div className="sched-command-cell">
          <span className="eyebrow">Pendentes de análise</span>
          <strong className="sched-command-val mono">{counts.pending}</strong>
          <span className="sched-command-sub">Aguardando decisão da direção/supervisão</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Aceitas</span>
          <strong className="sched-command-val mono">{counts.approved}</strong>
          <span className="sched-command-sub">Alterações aplicadas automaticamente</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Recusadas</span>
          <strong className="sched-command-val mono">{counts.rejected}</strong>
          <span className="sched-command-sub">Com justificativa registrada ao docente</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell sched-command-cell--view">
          <span className="eyebrow">Situação</span>
          <SegmentedControl<StatusFilter>
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
            options={[
              { value: 'PENDING', label: `Pendentes (${counts.pending})` },
              { value: 'APPROVED', label: 'Aceitas' },
              { value: 'REJECTED', label: 'Recusadas' },
              { value: 'ALL', label: 'Todas' },
            ]}
          />
        </div>
      </section>

      {success && <Alert variant="success">{success}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}

      <section className="page-card page-card--flush swiss-reveal">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Fila de análise docente</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Solicitações de compromissos e matérias
            </h2>
            <p className="page-card__sub">
              Ao aceitar, o sistema atualiza automaticamente os compromissos ou matérias do professor.
              Ao recusar, a justificativa é exibida ao solicitante.
            </p>
          </div>

          <div className="inline-actions">
            <select
              aria-label="Filtrar por tipo de solicitação"
              className="ui-input"
              style={{ width: 175, height: 34 }}
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as TypeFilter);
                setPage(1);
              }}
            >
              <option value="ALL">Todos os tipos</option>
              <option value="COMMITMENTS">Compromissos</option>
              <option value="SUBJECTS">Matérias</option>
            </select>

            <div style={{ minWidth: 230 }}>
              <InputField
                id="search-requests"
                label=""
                placeholder="Buscar professor, matéria ou motivo..."
                leftIcon={<Search size={14} />}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </div>

        {loading ? (
          <AccordionSkeleton rows={5} />
        ) : filteredRequests.length === 0 ? (
          <div className="empty-state">
            <ClipboardCheck size={26} strokeWidth={1.6} />
            <strong>
              {statusFilter === 'PENDING'
                ? 'Nenhuma solicitação pendente'
                : 'Nenhuma solicitação encontrada'}
            </strong>
            <span className="muted-text">
              {searchQuery || typeFilter !== 'ALL'
                ? 'Nenhum registro corresponde aos filtros selecionados.'
                : 'Quando professores solicitarem alteração de compromissos ou matérias, elas aparecerão aqui para aprovação.'}
            </span>
          </div>
        ) : (
          <div>
            <div className="swiss-accordion">
              {paged.map((req) => {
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
                    isOpen={accordion.isOpen(req.id)}
                    onToggle={accordion.toggle}
                    leading={
                      <span className="code-badge">{getRequestTypeShortTag(req.requestType)}</span>
                    }
                    title={req.teacherName}
                    subtitle={
                      <span>
                        {getRequestTypeLabel(req.requestType)} ·{' '}
                        <span className="mono">{formatDate(req.createdAt)}</span>
                      </span>
                    }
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
                          Revise os dados atuais e solicitados antes de registrar sua decisão.
                        </span>
                        <div className="inline-actions">
                          <Button
                            type="button"
                            variant="danger"
                            className="btn-sm"
                            onClick={() => openReviewModal(req, 'REJECTED')}
                          >
                            <XCircle size={13} />
                            Recusar
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            className="btn-sm"
                            onClick={() => openReviewModal(req, 'APPROVED')}
                          >
                            <CheckCircle2 size={13} />
                            Aceitar solicitação
                          </Button>
                        </div>
                      </div>
                    ) : (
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

            <PaginationBar
              totalItems={filteredRequests.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="solicitações"
            />
          </div>
        )}
      </section>

      {/* Modal 3-Zonas: Aceitar ou Recusar com Justificativa */}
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
                    : 'Recusa justificada'}
                </span>
                <h2 id="review-modal-title" className="swiss-modal__title">
                  {reviewTarget.decision === 'APPROVED' ? 'Aceitar' : 'Recusar'} solicitação de{' '}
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
              {modalError && <Alert variant="error">{modalError}</Alert>}

              <div className="sub-panel">
                <ChangeRequestDiff req={reviewTarget.request} />
              </div>

              <div className="ui-field">
                <label htmlFor="review-notes" className="ui-label">
                  {reviewTarget.decision === 'REJECTED'
                    ? 'Justificativa da recusa (obrigatória)'
                    : 'Observação (opcional)'}
                </label>
                <textarea
                  id="review-notes"
                  className="ui-input"
                  rows={3}
                  style={{ height: 'auto', padding: '9px 11px', resize: 'vertical' }}
                  placeholder={
                    reviewTarget.decision === 'REJECTED'
                      ? 'Explique ao professor o motivo pelo qual a solicitação foi recusada...'
                      : 'Ex.: Alteração aprovada conforme planejamento da escola'
                  }
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  required={reviewTarget.decision === 'REJECTED'}
                />
              </div>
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
                {reviewTarget.decision === 'APPROVED' ? 'Confirmar aceite' : 'Confirmar recusa'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
