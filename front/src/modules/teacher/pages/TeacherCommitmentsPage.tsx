import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Edit3, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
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

interface TeacherCommitmentsPageProps {
  token: string;
}

type TeacherTab = 'commitments' | 'requests';

const WEEKDAYS = [
  { value: 1, label: 'Seg' },
  { value: 2, label: 'Ter' },
  { value: 3, label: 'Qua' },
  { value: 4, label: 'Qui' },
  { value: 5, label: 'Sex' },
  { value: 6, label: 'Sáb' },
];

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

export function TeacherCommitmentsPage({ token }: TeacherCommitmentsPageProps) {
  const [activeTab, setActiveTab] = useState<TeacherTab>('commitments');
  const [commitments, setCommitments] = useState<TeacherCommitment[]>([]);
  const [requests, setRequests] = useState<TeacherChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Modal: Novo impedimento
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDays, setNewDays] = useState<number[]>([1]);
  const [newStart, setNewStart] = useState('08:00');
  const [newEnd, setNewEnd] = useState('10:00');
  const [submitting, setSubmitting] = useState(false);

  // Modal: Solicitar alteração
  const [editTarget, setEditTarget] = useState<TeacherCommitment | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDays, setEditDays] = useState<number[]>([]);
  const [editStart, setEditStart] = useState('08:00');
  const [editEnd, setEditEnd] = useState('10:00');
  const [editNotes, setEditNotes] = useState('');

  // Modal: Solicitar remoção
  const [deleteTarget, setDeleteTarget] = useState<TeacherCommitment | null>(null);
  const [deleteNotes, setDeleteNotes] = useState('');

  const commAccordion = useAccordionState(false);
  const reqAccordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cList, rList] = await Promise.all([
        authApi.listCommitments(token),
        authApi.listChangeRequests(token),
      ]);
      setCommitments(cList);
      setRequests(rList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar seus impedimentos.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').length,
    [requests],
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
      setSuccess('Impedimento cadastrado com sucesso. Ele será respeitado nas próximas gerações de grade.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar impedimento.');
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
      setActiveTab('requests');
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
      setActiveTab('requests');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar solicitação de remoção.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack">
      {/* Faixa de controle estruturada */}
      <section className="sched-command-strip" aria-label="Resumo de impedimentos">
        <div className="sched-command-cell">
          <span className="eyebrow">Impedimentos ativos</span>
          <strong className="sched-command-val mono">{commitments.length}</strong>
          <span className="sched-command-sub">Bloqueados automaticamente na geração</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Solicitações em análise</span>
          <strong className="sched-command-val mono">{pendingCount}</strong>
          <span className="sched-command-sub">Aguardando aprovação da direção/supervisão</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell sched-command-cell--view">
          <span className="eyebrow">Visualização</span>
          <SegmentedControl<TeacherTab>
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'commitments', label: `Meus Impedimentos (${commitments.length})` },
              { value: 'requests', label: `Solicitações (${requests.length})` },
            ]}
          />
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Novo registro</span>
          <Button
            type="button"
            variant="primary"
            className="btn-sm"
            onClick={() => {
              setError(null);
              setCreateOpen(true);
            }}
          >
            <Plus size={14} />
            Cadastrar impedimento
          </Button>
        </div>
      </section>

      {success && <Alert variant="success">{success}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}

      {activeTab === 'commitments' ? (
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Agenda de indisponibilidade</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                Impedimentos cadastrados
              </h2>
              <p className="page-card__sub">
                Alterações ou remoções após o cadastro exigem aprovação da direção ou supervisão.
              </p>
            </div>
            <span className="mono muted-text">{commitments.length} registro(s)</span>
          </div>

          {loading ? (
            <AccordionSkeleton rows={4} />
          ) : commitments.length === 0 ? (
            <div className="empty-state">
              <Clock size={26} strokeWidth={1.6} />
              <strong>Nenhum impedimento cadastrado</strong>
              <p className="muted-text" style={{ margin: 0, maxWidth: 440 }}>
                Cadastre os dias e horários em que você não pode lecionar (ex.: aula em outra
                instituição ou formação). A grade automática respeitará todos os registros.
              </p>
              <div style={{ marginTop: 10 }}>
                <Button type="button" className="btn-sm" onClick={() => setCreateOpen(true)}>
                  <Plus size={14} />
                  Cadastrar primeiro impedimento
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
                      <span className="eyebrow">Intervalo bloqueado</span>
                      <span className="swiss-accordion__meta-value mono">
                        {c.startTime}–{c.endTime}
                      </span>
                    </div>
                  </div>

                  <div className="swiss-accordion__footer">
                    <span className="muted-text">
                      {c.hasPendingRequest
                        ? 'Já existe uma solicitação aguardando análise para este impedimento.'
                        : 'Precisa corrigir ou remover? Envie uma solicitação para aprovação.'}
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
          )}
        </section>
      ) : (
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Histórico de aprovações</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                Minhas solicitações de alteração
              </h2>
            </div>
            <span className="mono muted-text">{requests.length} solicitação(ões)</span>
          </div>

          {loading ? (
            <AccordionSkeleton rows={4} />
          ) : requests.length === 0 ? (
            <div className="empty-state">
              <strong>Nenhuma solicitação enviada ainda</strong>
              <span className="muted-text">
                Quando você solicitar alteração de matérias ou impedimentos, o status aparecerá aqui.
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
                          Decisão de {req.reviewedByName ?? 'Gestão'}{' '}
                          {req.reviewedAt ? `· ${formatDate(req.reviewedAt)}` : ''}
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
      )}

      {/* Modal 3-Zonas: Cadastrar Novo Impedimento */}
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
                <span className="eyebrow">Novo impedimento</span>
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
                label="Motivo do impedimento (visível para direção e supervisão)"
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
                Cadastrar impedimento
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 3-Zonas: Solicitar Alteração de Impedimento */}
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
                  Alterar impedimento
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
                label="Novo motivo do impedimento (visível para direção e supervisão)"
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
                placeholder="Ex.: Mudança de horário na outra instituição a partir do próximo mês"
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

      {/* Modal 3-Zonas: Solicitar Remoção de Impedimento */}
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
                  Remover impedimento?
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
    </div>
  );
}
