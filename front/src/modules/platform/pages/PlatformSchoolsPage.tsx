import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, Check, Copy, Link2, Plus, Power } from 'lucide-react';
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
  PlatformSchoolSummary,
} from '@/modules/identity/types/auth.types';

const PAGE_SIZE = 10;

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

interface PlatformSchoolsPageProps {
  token: string;
}

export function PlatformSchoolsPage({ token }: PlatformSchoolsPageProps) {
  const [loading, setLoading] = useState(true);
  const [schools, setSchools] = useState<PlatformSchoolSummary[]>([]);
  const [page, setPage] = useState(1);
  const [schoolName, setSchoolName] = useState('');
  const [directorEmails, setDirectorEmails] = useState<Record<string, string>>({});
  const [lastInvite, setLastInvite] = useState<CreatedInviteResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const accordion = useAccordionState(false);

  const loadSchools = useCallback(async () => {
    try {
      setSchools(await authApi.listSchools(token));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar escolas.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadSchools();
  }, [loadSchools]);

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
      await loadSchools();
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
      await authApi.updateSchoolStatus(token, school.id, nextActive, nextActive ? 'ACTIVE' : 'SUSPENDED');
      await loadSchools();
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
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao gerar link de diretor.');
    }
  }

  const inviteUrl = lastInvite ? `${window.location.origin}${lastInvite.invitePath}` : '';
  const paged = schools.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page-stack">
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

      <section className="page-card">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Onboarding institucional</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Cadastrar nova escola
            </h2>
            <p className="page-card__sub">
              O administrador gerencia apenas status, pagamento e emissão do convite de diretor.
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
              {paged.map((school) => (
                <AccordionItem
                  key={school.id}
                  id={school.id}
                  isOpen={accordion.isOpen(school.id)}
                  onToggle={accordion.toggle}
                  title={school.name}
                  subtitle={<span className="mono">/{school.slug}</span>}
                  trailing={
                    <>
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
                            setDirectorEmails((prev) => ({ ...prev, [school.id]: e.target.value }))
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

                  <div className="swiss-accordion__footer">
                    <span className="muted-text">
                      Dados internos da escola são isolados do administrador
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
              ))}
            </div>

            <PaginationBar
              totalItems={schools.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="escolas"
            />
          </div>
        )}
      </section>
    </div>
  );
}
