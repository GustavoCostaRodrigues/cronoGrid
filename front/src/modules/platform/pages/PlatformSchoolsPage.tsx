import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Ban, Building2, Check, Copy, Link2, Plus, Power, Search, ShieldCheck } from 'lucide-react';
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
import type {
  CreatedInviteResponse,
  PlatformDirectorInviteAudit,
  PlatformSchoolSummary,
} from '@/modules/identity/types/auth.types';

const PAGE_SIZE = 10;

type PlatformTab = 'schools' | 'audit';
type AuditFilter = 'ALL' | 'USED' | 'ACTIVE' | 'CLOSED';

const BILLING_LABELS: Record<string, string> = {
  ACTIVE: 'Em dia',
  PAST_DUE: 'Pendente',
  SUSPENDED: 'Suspenso',
};

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function getInviteStatus(inv: PlatformDirectorInviteAudit): {
  label: string;
  variant: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  category: 'USED' | 'ACTIVE' | 'CLOSED';
} {
  if (inv.usesCount >= inv.maxUses || inv.usages.length > 0) {
    return { label: 'Utilizado', variant: 'success', category: 'USED' };
  }
  if (inv.revokedAt) {
    return { label: 'Revogado', variant: 'danger', category: 'CLOSED' };
  }
  if (!inv.isUsable) {
    return { label: 'Expirado', variant: 'neutral', category: 'CLOSED' };
  }
  return { label: 'Ativo (aguardando)', variant: 'warning', category: 'ACTIVE' };
}

interface PlatformSchoolsPageProps {
  token: string;
}

export function PlatformSchoolsPage({ token }: PlatformSchoolsPageProps) {
  const [activeTab, setActiveTab] = useState<PlatformTab>('schools');
  const [loading, setLoading] = useState(true);
  const [schools, setSchools] = useState<PlatformSchoolSummary[]>([]);
  const [invites, setInvites] = useState<PlatformDirectorInviteAudit[]>([]);
  const [schoolsPage, setSchoolsPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('ALL');
  const [auditSearch, setAuditSearch] = useState('');

  const [schoolName, setSchoolName] = useState('');
  const [directorEmails, setDirectorEmails] = useState<Record<string, string>>({});
  const [lastInvite, setLastInvite] = useState<CreatedInviteResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const schoolAccordion = useAccordionState(false);
  const auditAccordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    try {
      const [schoolList, inviteList] = await Promise.all([
        authApi.listSchools(token),
        authApi.listPlatformDirectorInvites(token),
      ]);
      setSchools(schoolList);
      setInvites(inviteList);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao carregar dados do painel administrativo.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const invitesBySchool = useMemo(() => {
    const map = new Map<string, PlatformDirectorInviteAudit[]>();
    for (const inv of invites) {
      const list = map.get(inv.tenantId) ?? [];
      list.push(inv);
      map.set(inv.tenantId, list);
    }
    return map;
  }, [invites]);

  const totalRegistrations = useMemo(
    () => invites.reduce((acc, inv) => acc + inv.usages.length, 0),
    [invites],
  );

  const activeInvitesCount = useMemo(
    () => invites.filter((inv) => inv.isUsable).length,
    [invites],
  );

  const filteredAuditInvites = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return invites.filter((inv) => {
      const st = getInviteStatus(inv);
      if (auditFilter !== 'ALL' && st.category !== auditFilter) return false;
      if (!q) return true;

      const hay = [
        inv.schoolName,
        inv.targetEmail ?? '',
        inv.createdBy.fullName,
        inv.createdBy.email,
        ...inv.usages.flatMap((u) => [u.fullName, u.email]),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [invites, auditFilter, auditSearch]);

  async function handleCreateSchool(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (schoolName.trim().length < 3) {
      setError('Informe o nome da escola (mínimo 3 caracteres).');
      return;
    }
    setIsCreating(true);
    try {
      await authApi.createSchool(token, schoolName.trim());
      setSchoolName('');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar escola.');
    } finally {
      setIsCreating(false);
    }
  }

  async function handleToggleStatus(school: PlatformSchoolSummary) {
    setError(null);
    const nextActive = !school.isActive;
    try {
      await authApi.updateSchoolStatus(
        token,
        school.id,
        nextActive,
        nextActive ? 'ACTIVE' : 'SUSPENDED',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao alterar status.');
    }
  }

  async function handleCreateDirectorInvite(schoolId: string) {
    setError(null);
    setCopied(false);
    const targetEmail = (directorEmails[schoolId] ?? '').trim() || null;
    try {
      const created = await authApi.createDirectorInvite(token, schoolId, targetEmail);
      setLastInvite(created);
      setDirectorEmails((prev) => ({ ...prev, [schoolId]: '' }));
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao gerar link de diretor.');
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setError(null);
    setRevokingId(inviteId);
    try {
      await authApi.revokePlatformDirectorInvite(token, inviteId);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao revogar link.');
    } finally {
      setRevokingId(null);
    }
  }

  const inviteUrl = lastInvite ? `${window.location.origin}${lastInvite.invitePath}` : '';
  const pagedSchools = schools.slice((schoolsPage - 1) * PAGE_SIZE, schoolsPage * PAGE_SIZE);
  const pagedAudit = filteredAuditInvites.slice((auditPage - 1) * PAGE_SIZE, auditPage * PAGE_SIZE);

  return (
    <div className="page-stack">
      {/* Faixa de comando estruturada do Admin da Plataforma */}
      <section className="sched-command-strip" aria-label="Resumo da plataforma">
        <div className="sched-command-cell">
          <span className="eyebrow">Escolas cadastradas</span>
          <strong className="sched-command-val mono">{schools.length}</strong>
          <span className="sched-command-sub">
            <span className="mono">{schools.filter((s) => s.isActive).length}</span> ativa(s) na plataforma
          </span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Links de diretores</span>
          <strong className="sched-command-val mono">{invites.length}</strong>
          <span className="sched-command-sub">
            <span className="mono">{activeInvitesCount}</span> ativo(s) aguardando cadastro
          </span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell">
          <span className="eyebrow">Cadastros realizados</span>
          <strong className="sched-command-val mono">{totalRegistrations}</strong>
          <span className="sched-command-sub">Diretores registrados via link</span>
        </div>

        <div className="sched-command-divider" aria-hidden="true" />

        <div className="sched-command-cell sched-command-cell--view">
          <span className="eyebrow">Visualização</span>
          <SegmentedControl<PlatformTab>
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'schools', label: `Escolas (${schools.length})` },
              { value: 'audit', label: `Auditoria de Links (${invites.length})` },
            ]}
          />
        </div>
      </section>

      {error && <Alert variant="error">{error}</Alert>}

      {lastInvite && (
        <div className="invite-result-banner swiss-reveal">
          <div>
            <strong style={{ fontSize: 13 }}>
              Link de cadastro de Diretor — {lastInvite.schoolName}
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

      {activeTab === 'schools' ? (
        <>
          <section className="page-card">
            <div className="page-card__head">
              <div>
                <span className="eyebrow">Onboarding institucional</span>
                <h2 className="page-card__title" style={{ marginTop: 2 }}>
                  Cadastrar nova escola
                </h2>
                <p className="page-card__sub">
                  O administrador gerencia apenas status, pagamento, emissão e auditoria dos convites de diretor.
                </p>
              </div>
            </div>
            <form className="form-grid-3" onSubmit={handleCreateSchool} style={{ alignItems: 'end' }}>
              <div style={{ gridColumn: 'span 2' }}>
                <InputField
                  id="platform-school-name"
                  label="Nome da escola"
                  placeholder="Ex.: Colégio Horizonte"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                />
              </div>
              <Button type="submit" isLoading={isCreating}>
                <Plus size={15} />
                Cadastrar escola
              </Button>
            </form>
          </section>

          <section className="page-card page-card--flush">
            <div className="page-card__head">
              <div>
                <span className="eyebrow">Base de clientes</span>
                <h2 className="page-card__title" style={{ marginTop: 2 }}>
                  Escolas cadastradas
                </h2>
              </div>
              <span className="mono muted-text">{schools.length} escola(s)</span>
            </div>

            {loading ? (
              <AccordionSkeleton rows={4} />
            ) : schools.length === 0 ? (
              <div className="empty-state">
                <Building2 size={24} />
                <strong>Nenhuma escola cadastrada</strong>
                <span>Cadastre a primeira instituição acima para emitir o link do diretor.</span>
              </div>
            ) : (
              <div className="swiss-reveal">
                <div className="swiss-accordion">
                  {pagedSchools.map((school) => {
                    const schoolInvites = invitesBySchool.get(school.id) ?? [];
                    const usedCount = schoolInvites.reduce((acc, inv) => acc + inv.usages.length, 0);

                    return (
                      <AccordionItem
                        key={school.id}
                        id={school.id}
                        isOpen={schoolAccordion.isOpen(school.id)}
                        onToggle={schoolAccordion.toggle}
                        title={school.name}
                        subtitle={<span className="mono">/{school.slug}</span>}
                        trailing={
                          <>
                            <StatusBadge variant="neutral">
                              <span className="mono">
                                {usedCount}/{schoolInvites.length} links usados
                              </span>
                            </StatusBadge>
                            <StatusBadge
                              variant={
                                school.billingStatus === 'ACTIVE'
                                  ? 'success'
                                  : school.billingStatus === 'PAST_DUE'
                                    ? 'warning'
                                    : 'danger'
                              }
                            >
                              {BILLING_LABELS[school.billingStatus] ?? school.billingStatus}
                            </StatusBadge>
                            <StatusBadge variant={school.isActive ? 'success' : 'danger'} dot>
                              {school.isActive ? 'Ativa' : 'Inativa'}
                            </StatusBadge>
                          </>
                        }
                      >
                        <div className="swiss-accordion__meta-grid">
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Identificador</span>
                            <span className="swiss-accordion__meta-value mono">/{school.slug}</span>
                          </div>
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Cadastrada em</span>
                            <span className="swiss-accordion__meta-value mono">
                              {formatDate(school.createdAt)}
                            </span>
                          </div>
                          <div className="swiss-accordion__meta-block">
                            <span className="eyebrow">Situação financeira</span>
                            <span className="swiss-accordion__meta-value">
                              {BILLING_LABELS[school.billingStatus] ?? school.billingStatus}
                            </span>
                          </div>
                        </div>

                        <div className="sub-panel">
                          <span className="eyebrow">Emitir link de cadastro para Diretor</span>
                          <div className="form-grid-3" style={{ alignItems: 'end' }}>
                            <div style={{ gridColumn: 'span 2' }}>
                              <InputField
                                id={`dir-email-${school.id}`}
                                label="E-mail do diretor (opcional)"
                                placeholder="diretor@escola.edu.br"
                                value={directorEmails[school.id] ?? ''}
                                onChange={(e) =>
                                  setDirectorEmails((prev) => ({
                                    ...prev,
                                    [school.id]: e.target.value,
                                  }))
                                }
                              />
                            </div>
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              disabled={!school.isActive}
                              onClick={() => void handleCreateDirectorInvite(school.id)}
                            >
                              <Link2 size={13} />
                              Gerar link Diretor
                            </Button>
                          </div>
                        </div>

                        {/* Auditoria de links emitidos para esta escola */}
                        <div className="sub-panel">
                          <div className="sub-panel__head">
                            <span className="eyebrow">Auditoria de links de diretor desta escola</span>
                            <span className="mono muted-text" style={{ fontSize: 11.5 }}>
                              {schoolInvites.length} link(s)
                            </span>
                          </div>

                          {schoolInvites.length === 0 ? (
                            <span className="muted-text">
                              Nenhum link de diretor emitido para esta escola ainda.
                            </span>
                          ) : (
                            <div className="audit-list">
                              {schoolInvites.map((inv) => {
                                const st = getInviteStatus(inv);
                                return (
                                  <div
                                    key={inv.id}
                                    className="audit-item"
                                    style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}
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
                                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                                          Emitido por {inv.createdBy.fullName}{' '}
                                          <span className="mono muted-text" style={{ fontWeight: 400 }}>
                                            em {formatDateTime(inv.createdAt)}
                                          </span>
                                        </span>
                                        <span className="muted-text">
                                          {inv.targetEmail
                                            ? `Restrito ao e-mail: ${inv.targetEmail}`
                                            : 'Sem restrição de e-mail'}{' '}
                                          · Expira em <span className="mono">{formatDate(inv.expiresAt)}</span>
                                        </span>
                                      </div>

                                      <div className="inline-actions">
                                        <StatusBadge variant={st.variant} dot>
                                          {st.label}
                                        </StatusBadge>
                                        {inv.isUsable && (
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            className="btn-sm"
                                            isLoading={revokingId === inv.id}
                                            onClick={() => void handleRevokeInvite(inv.id)}
                                          >
                                            <Ban size={12} />
                                            Revogar
                                          </Button>
                                        )}
                                      </div>
                                    </div>

                                    {inv.usages.length > 0 ? (
                                      inv.usages.map((u) => (
                                        <div
                                          key={`${inv.id}-${u.userId}`}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: 10,
                                            flexWrap: 'wrap',
                                            padding: '7px 10px',
                                            borderRadius: 'var(--radius-xs)',
                                            backgroundColor: 'var(--status-success-bg)',
                                            border: '1px solid var(--status-success-stroke)',
                                          }}
                                        >
                                          <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                            <strong style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                                              Cadastrado por: {u.fullName}
                                            </strong>
                                            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                                              {u.email || 'E-mail indisponível'}
                                            </span>
                                          </div>
                                          <span className="mono" style={{ fontSize: 11.5, color: 'var(--status-success-text)', fontWeight: 600 }}>
                                            {formatDateTime(u.usedAt)}
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <span className="muted-text" style={{ fontSize: 11.5 }}>
                                        Nenhum cadastro realizado por este link.
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="swiss-accordion__footer">
                          <span className="muted-text">
                            Dados internos da escola (professores, matérias e grades) permanecem isolados
                          </span>
                          <Button
                            variant={school.isActive ? 'danger' : 'primary'}
                            className="btn-sm"
                            onClick={() => void handleToggleStatus(school)}
                          >
                            <Power size={13} />
                            {school.isActive ? 'Inativar escola' : 'Ativar escola'}
                          </Button>
                        </div>
                      </AccordionItem>
                    );
                  })}
                </div>

                <PaginationBar
                  totalItems={schools.length}
                  page={schoolsPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setSchoolsPage}
                  itemLabel="escolas"
                />
              </div>
            )}
          </section>
        </>
      ) : (
        /* Aba Global: Auditoria de Links de Diretores */
        <section className="page-card page-card--flush swiss-reveal">
          <div className="page-card__head">
            <div>
              <span className="eyebrow">Rastreabilidade de onboarding</span>
              <h2 className="page-card__title" style={{ marginTop: 2 }}>
                Auditoria geral de links de diretores
              </h2>
              <p className="page-card__sub">
                Acompanhe quem gerou cada link, quem realizou o cadastro, o e-mail utilizado e a data/hora.
              </p>
            </div>

            <div className="inline-actions">
              <div style={{ minWidth: 230 }}>
                <InputField
                  id="audit-search"
                  label=""
                  placeholder="Buscar escola, nome ou e-mail..."
                  leftIcon={<Search size={14} />}
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                />
              </div>
              <SegmentedControl<AuditFilter>
                value={auditFilter}
                onChange={(val) => {
                  setAuditFilter(val);
                  setAuditPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'Todos' },
                  { value: 'USED', label: 'Utilizados' },
                  { value: 'ACTIVE', label: 'Ativos' },
                  { value: 'CLOSED', label: 'Encerrados' },
                ]}
              />
            </div>
          </div>

          {loading ? (
            <AccordionSkeleton rows={5} />
          ) : filteredAuditInvites.length === 0 ? (
            <div className="empty-state">
              <ShieldCheck size={26} strokeWidth={1.6} />
              <strong>Nenhum link encontrado</strong>
              <span className="muted-text">
                {auditSearch || auditFilter !== 'ALL'
                  ? 'Nenhum link corresponde aos filtros aplicados.'
                  : 'Emita links de cadastro para diretores na aba Escolas para acompanhar a auditoria aqui.'}
              </span>
            </div>
          ) : (
            <div>
              <div className="swiss-accordion">
                {pagedAudit.map((inv) => {
                  const st = getInviteStatus(inv);
                  const firstUsage = inv.usages[0];

                  return (
                    <AccordionItem
                      key={inv.id}
                      id={inv.id}
                      isOpen={auditAccordion.isOpen(inv.id)}
                      onToggle={auditAccordion.toggle}
                      title={inv.schoolName}
                      subtitle={
                        firstUsage ? (
                          <span>
                            Cadastrado por <strong>{firstUsage.fullName}</strong> (
                            <span className="mono">{firstUsage.email}</span>) em{' '}
                            <span className="mono">{formatDateTime(firstUsage.usedAt)}</span>
                          </span>
                        ) : (
                          <span>
                            Emitido em <span className="mono">{formatDateTime(inv.createdAt)}</span>
                            {inv.targetEmail ? ` · Restrito a ${inv.targetEmail}` : ''}
                          </span>
                        )
                      }
                      trailing={
                        <StatusBadge variant={st.variant} dot>
                          {st.label}
                        </StatusBadge>
                      }
                    >
                      <div className="swiss-accordion__meta-grid">
                        <div className="swiss-accordion__meta-block">
                          <span className="eyebrow">Gerado por</span>
                          <span className="swiss-accordion__meta-value">{inv.createdBy.fullName}</span>
                          <span className="muted-text mono">{inv.createdBy.email}</span>
                        </div>
                        <div className="swiss-accordion__meta-block">
                          <span className="eyebrow">Emitido em</span>
                          <span className="swiss-accordion__meta-value mono">
                            {formatDateTime(inv.createdAt)}
                          </span>
                        </div>
                        <div className="swiss-accordion__meta-block">
                          <span className="eyebrow">Validade</span>
                          <span className="swiss-accordion__meta-value mono">
                            {formatDateTime(inv.expiresAt)}
                          </span>
                        </div>
                        <div className="swiss-accordion__meta-block">
                          <span className="eyebrow">Restrição de e-mail</span>
                          <span className="swiss-accordion__meta-value mono">
                            {inv.targetEmail ?? 'Qualquer e-mail'}
                          </span>
                        </div>
                      </div>

                      <div className="sub-panel">
                        <span className="eyebrow">Cadastro(s) realizado(s) com este link</span>
                        {inv.usages.length === 0 ? (
                          <span className="muted-text">
                            Este link ainda não foi utilizado para cadastro.
                          </span>
                        ) : (
                          <div className="audit-list">
                            {inv.usages.map((u) => (
                              <div key={`${inv.id}-${u.userId}`} className="audit-item">
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  <strong style={{ fontSize: 13 }}>{u.fullName}</strong>
                                  <span className="muted-text mono">{u.email || '--'}</span>
                                </div>
                                <span className="code-badge">{formatDateTime(u.usedAt)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {inv.isUsable && (
                        <div className="swiss-accordion__footer">
                          <span className="muted-text">
                            Link ativo e disponível para 1 cadastro de diretor
                          </span>
                          <Button
                            type="button"
                            variant="danger"
                            className="btn-sm"
                            isLoading={revokingId === inv.id}
                            onClick={() => void handleRevokeInvite(inv.id)}
                          >
                            <Ban size={13} />
                            Revogar link
                          </Button>
                        </div>
                      )}
                    </AccordionItem>
                  );
                })}
              </div>

              <PaginationBar
                totalItems={filteredAuditInvites.length}
                page={auditPage}
                pageSize={PAGE_SIZE}
                onPageChange={setAuditPage}
                itemLabel="links"
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
