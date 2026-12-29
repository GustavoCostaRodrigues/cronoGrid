import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Check, Copy, Link2, Trash2, UserCheck } from 'lucide-react';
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
import type {
  CreatedInviteResponse,
  SchoolInviteSummary,
  SubjectDetail,
} from '@/modules/identity/types/auth.types';

const PAGE_SIZE = 8;

const ROLE_LABELS: Record<string, string> = {
  SUPERVISOR: 'Supervisor',
  TEACHER: 'Professor',
};

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

interface InvitesPageProps {
  token: string;
  isDirector: boolean;
  onNavigate: (path: string) => void;
}

export function InvitesPage({ token, isDirector, onNavigate }: InvitesPageProps) {
  const [loading, setLoading] = useState(true);
  const [invites, setInvites] = useState<SchoolInviteSummary[]>([]);
  const [subjects, setSubjects] = useState<SubjectDetail[]>([]);
  const [page, setPage] = useState(1);
  const accordion = useAccordionState(false);

  const [targetRole, setTargetRole] = useState<'SUPERVISOR' | 'TEACHER'>('TEACHER');
  const [targetEmail, setTargetEmail] = useState('');
  const [maxUses, setMaxUses] = useState('15');
  const [lastInvite, setLastInvite] = useState<CreatedInviteResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [invList, subList] = await Promise.all([
        authApi.listSchoolInvites(token),
        authApi.listSubjects(token),
      ]);
      setInvites(invList);
      setSubjects(subList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar links de convite.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const effectiveRole = isDirector ? targetRole : 'TEACHER';
  const blockedByNoSubjects = !loading && effectiveRole === 'TEACHER' && subjects.length === 0;

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCopied(false);
    setIsSubmitting(true);
    try {
      const created = await authApi.createSchoolInvite(token, {
        targetRole: effectiveRole,
        targetEmail: targetEmail.trim() || null,
        maxUses: targetEmail.trim() ? 1 : Number(maxUses) || 1,
        expiresInDays: 7,
      });
      setLastInvite(created);
      setTargetEmail('');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao gerar link de convite.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRevoke(inviteId: string) {
    setError(null);
    try {
      await authApi.revokeSchoolInvite(token, inviteId);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao revogar convite.');
    }
  }

  const inviteUrl = lastInvite ? `${window.location.origin}${lastInvite.invitePath}` : '';
  const pagedInvites = invites.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page-stack">
      {error && <Alert variant="error">{error}</Alert>}

      {lastInvite && (
        <div className="invite-result-banner swiss-reveal">
          <div>
            <strong style={{ fontSize: 13 }}>
              Link gerado para {ROLE_LABELS[lastInvite.targetRole] ?? lastInvite.targetRole}
            </strong>
            <code>{inviteUrl}</code>
          </div>
          <Button
            variant="secondary"
            className="btn-sm"
            onClick={() => {
              void navigator.clipboard.writeText(inviteUrl);
              setCopied(true);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copiado' : 'Copiar link'}
          </Button>
        </div>
      )}

      <section className="page-card">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Emissão</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Gerar link de convite
            </h2>
            <p className="page-card__sub">
              {isDirector
                ? 'Diretores podem emitir convites para supervisores e professores.'
                : 'Supervisores podem emitir links de cadastro para professores.'}
            </p>
          </div>
        </div>

        {blockedByNoSubjects && (
          <div style={{ marginBottom: 14 }}>
            <Alert variant="info">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <span>
                  Cadastre ao menos uma matéria antes de convidar professores para que eles possam
                  selecionar as disciplinas no cadastro.
                </span>
                <Button
                  variant="secondary"
                  className="btn-sm"
                  type="button"
                  onClick={() => onNavigate('/materias')}
                >
                  <BookOpen size={14} />
                  Ir para Matérias
                </Button>
              </div>
            </Alert>
          </div>
        )}

        <form className="form-grid-4" onSubmit={handleCreateInvite} style={{ alignItems: 'end' }}>
          <div className="ui-field">
            <label htmlFor="inv-role" className="ui-label">
              Cargo do convidado
            </label>
            <select
              id="inv-role"
              className="ui-input"
              value={effectiveRole}
              disabled={!isDirector}
              onChange={(e) => setTargetRole(e.target.value as 'SUPERVISOR' | 'TEACHER')}
            >
              <option value="TEACHER">Professor</option>
              {isDirector && <option value="SUPERVISOR">Supervisor</option>}
            </select>
          </div>

          <InputField
            id="inv-email"
            label="E-mail específico (opcional)"
            placeholder="Vazio = link coletivo"
            value={targetEmail}
            onChange={(e) => setTargetEmail(e.target.value)}
          />

          <InputField
            id="inv-max"
            type="number"
            min={1}
            max={100}
            label="Limite de cadastros"
            className="mono"
            value={targetEmail.trim() ? '1' : maxUses}
            disabled={Boolean(targetEmail.trim())}
            onChange={(e) => setMaxUses(e.target.value)}
          />

          <Button type="submit" isLoading={isSubmitting} disabled={blockedByNoSubjects}>
            <Link2 size={14} />
            Gerar link
          </Button>
        </form>
      </section>

      {/* Lista Accordion de Convites + Auditoria */}
      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Auditoria</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Histórico e utilização dos links
            </h2>
          </div>
          <span className="mono muted-text">{invites.length} emitido(s)</span>
        </div>

        {loading ? (
          <AccordionSkeleton rows={4} />
        ) : invites.length === 0 ? (
          <div className="empty-state">
            <Link2 size={24} />
            <strong>Nenhum link de convite gerado</strong>
            <span>Gere o primeiro link acima para convidar sua equipe.</span>
          </div>
        ) : (
          <div className="swiss-reveal">
            <div className="swiss-accordion">
              {pagedInvites.map((inv) => (
                <AccordionItem
                  key={inv.id}
                  id={inv.id}
                  isOpen={accordion.isOpen(inv.id)}
                  onToggle={accordion.toggle}
                  leading={
                    <StatusBadge variant="info">
                      {ROLE_LABELS[inv.targetRole] ?? inv.targetRole}
                    </StatusBadge>
                  }
                  title={inv.targetEmail ?? 'Link coletivo de cadastro'}
                  subtitle={
                    <span>
                      Gerado por <strong>{inv.createdBy?.fullName ?? 'Usuário'}</strong> ·{' '}
                      <span className="mono">{formatDateTime(inv.createdAt)}</span>
                    </span>
                  }
                  trailing={
                    <>
                      <StatusBadge variant="neutral">
                        <span className="mono">
                          {inv.usesCount}/{inv.maxUses} uso(s)
                        </span>
                      </StatusBadge>
                      <StatusBadge
                        variant={inv.isUsable ? 'success' : inv.revokedAt ? 'danger' : 'neutral'}
                        dot={inv.isUsable || Boolean(inv.revokedAt)}
                      >
                        {inv.isUsable ? 'Ativo' : inv.revokedAt ? 'Revogado' : 'Encerrado'}
                      </StatusBadge>
                    </>
                  }
                >
                  <div className="swiss-accordion__meta-grid">
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Gerado por</span>
                      <span className="swiss-accordion__meta-value">
                        <strong>{inv.createdBy?.fullName ?? 'Usuário'}</strong>
                        {inv.createdBy?.email && (
                          <span className="muted-text" style={{ display: 'block' }}>
                            {inv.createdBy.email}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Criado em</span>
                      <span className="swiss-accordion__meta-value mono">
                        {formatDateTime(inv.createdAt)}
                      </span>
                    </div>
                    <div className="swiss-accordion__meta-block">
                      <span className="eyebrow">Expira em</span>
                      <span className="swiss-accordion__meta-value mono">
                        {formatDateTime(inv.expiresAt)}
                      </span>
                    </div>
                  </div>

                  <div className="sub-panel">
                    <span className="eyebrow">
                      Auditoria de quem utilizou este link ({inv.usages.length})
                    </span>
                    {inv.usages.length === 0 ? (
                      <span className="empty-val">Ainda não utilizado por nenhum usuário</span>
                    ) : (
                      <div className="audit-list">
                        {inv.usages.map((u) => (
                          <div key={`${inv.id}-${u.userId}`} className="audit-item">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <UserCheck size={13} style={{ color: 'var(--status-success-text)' }} />
                              <div>
                                <strong style={{ display: 'block', fontSize: 12.5 }}>
                                  {u.fullName}
                                </strong>
                                <span className="muted-text">{u.email}</span>
                              </div>
                            </div>
                            <span className="muted-text mono" style={{ fontSize: 11 }}>
                              {formatDateTime(u.usedAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="swiss-accordion__footer">
                    <span className="muted-text mono">
                      Utilizações: {inv.usesCount} de {inv.maxUses}
                    </span>
                    {inv.isUsable ? (
                      <Button
                        variant="danger"
                        className="btn-sm"
                        onClick={() => void handleRevoke(inv.id)}
                      >
                        <Trash2 size={13} />
                        Revogar link
                      </Button>
                    ) : (
                      <span className="muted-text">
                        {inv.revokedAt ? `Revogado em ${formatDateTime(inv.revokedAt)}` : 'Link encerrado'}
                      </span>
                    )}
                  </div>
                </AccordionItem>
              ))}
            </div>

            <PaginationBar
              totalItems={invites.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="links"
            />
          </div>
        )}
      </section>
    </div>
  );
}
