import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Power, Users } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  PaginationBar,
  SegmentedControl,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type { SchoolMember, TeacherCommitment } from '@/modules/identity/types/auth.types';
import { formatDaysShort } from '@/modules/scheduling/components/ChangeRequestDiff';

const PAGE_SIZE = 10;

const ROLE_LABELS: Record<string, string> = {
  DIRECTOR: 'Diretor',
  SUPERVISOR: 'Supervisor',
  TEACHER: 'Professor',
};

type RoleFilter = 'ALL' | 'DIRECTOR' | 'SUPERVISOR' | 'TEACHER';

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

interface MembersPageProps {
  token: string;
  isDirector: boolean;
  currentUserId: string;
}

export function MembersPage({ token, isDirector, currentUserId }: MembersPageProps) {
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<SchoolMember[]>([]);
  const [commitments, setCommitments] = useState<TeacherCommitment[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [commitmentsWarning, setCommitmentsWarning] = useState<string | null>(null);
  const accordion = useAccordionState(false);

  const loadData = useCallback(async () => {
    setError(null);
    setCommitmentsWarning(null);
    try {
      const [memberList, commitmentRes] = await Promise.all([
        authApi.listSchoolMembers(token),
        authApi
          .listCommitments(token)
          .then((data) => ({ ok: true as const, data }))
          .catch((err: unknown) => ({ ok: false as const, err })),
      ]);
      setMembers(memberList);
      if (commitmentRes.ok) {
        setCommitments(commitmentRes.data);
      } else {
        setCommitments([]);
        const err = commitmentRes.err;
        setCommitmentsWarning(
          err instanceof ApiClientError && err.status === 404
            ? 'Endpoint de compromissos não encontrado na API em execução. Reinicie o backend (dotnet run) para carregar as alterações.'
            : err instanceof ApiClientError
              ? err.message
              : 'Não foi possível carregar os compromissos dos professores.',
        );
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar colaboradores.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const commitmentsByTeacher = useMemo(() => {
    const map = new Map<string, TeacherCommitment[]>();
    for (const c of commitments) {
      const list = map.get(c.teacherUserId) ?? [];
      list.push(c);
      map.set(c.teacherUserId, list);
    }
    return map;
  }, [commitments]);

  async function handleToggle(member: SchoolMember) {
    setError(null);
    try {
      await authApi.updateMemberStatus(token, member.memberId, !member.isActive);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao alterar status da conta.');
    }
  }

  const filtered = roleFilter === 'ALL' ? members : members.filter((m) => m.role === roleFilter);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page-stack">
      {error && <Alert variant="error">{error}</Alert>}
      {commitmentsWarning && <Alert variant="error">{commitmentsWarning}</Alert>}

      {!isDirector && (
        <Alert variant="info">
          Somente o diretor pode ativar ou inativar contas de colaboradores da escola.
        </Alert>
      )}

      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Diretório da unidade</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Colaboradores da escola
            </h2>
          </div>

          <SegmentedControl
            value={roleFilter}
            onChange={(val) => {
              setRoleFilter(val);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'Todos' },
              { value: 'DIRECTOR', label: 'Diretores' },
              { value: 'SUPERVISOR', label: 'Supervisores' },
              { value: 'TEACHER', label: 'Professores' },
            ]}
          />
        </div>

        {loading ? (
          <AccordionSkeleton rows={5} />
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <Users size={24} />
            <strong>Nenhum colaborador encontrado</strong>
          </div>
        ) : (
          <div className="swiss-reveal">
            <div className="swiss-accordion">
              {paged.map((m) => {
                const isTeacher = m.role === 'TEACHER';
                const teacherCommitments = isTeacher
                  ? (commitmentsByTeacher.get(m.userId) ?? [])
                  : [];

                return (
                  <AccordionItem
                    key={m.memberId}
                    id={m.memberId}
                    isOpen={accordion.isOpen(m.memberId)}
                    onToggle={accordion.toggle}
                    title={m.fullName}
                    subtitle={m.email}
                    trailing={
                      <>
                        {isTeacher && (
                          <StatusBadge variant="neutral">
                            <Clock size={11} aria-hidden="true" />
                            <span className="mono">{teacherCommitments.length}</span>{' '}
                            {teacherCommitments.length === 1 ? 'compromisso' : 'compromissos'}
                          </StatusBadge>
                        )}
                        <StatusBadge variant="info">{ROLE_LABELS[m.role] ?? m.role}</StatusBadge>
                        <StatusBadge variant={m.isActive ? 'success' : 'danger'} dot>
                          {m.isActive ? 'Ativo' : 'Inativo'}
                        </StatusBadge>
                      </>
                    }
                  >
                    <div className="swiss-accordion__meta-grid">
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">E-mail de acesso</span>
                        <span className="swiss-accordion__meta-value">{m.email || '--'}</span>
                      </div>
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Cargo na instituição</span>
                        <span className="swiss-accordion__meta-value">
                          {ROLE_LABELS[m.role] ?? m.role}
                        </span>
                      </div>
                      <div className="swiss-accordion__meta-block">
                        <span className="eyebrow">Vinculado em</span>
                        <span className="swiss-accordion__meta-value mono">
                          {formatDate(m.createdAt)}
                        </span>
                      </div>
                    </div>

                    {isTeacher && (
                      <div className="sub-panel">
                        <div className="sub-panel__head">
                          <span className="eyebrow">Compromissos / Impedimentos cadastrados</span>
                          <span className="mono muted-text" style={{ fontSize: 11.5 }}>
                            {teacherCommitments.length} registro(s)
                          </span>
                        </div>

                        {teacherCommitments.length === 0 ? (
                          <span className="muted-text">
                            Nenhum compromisso ou impedimento cadastrado para este professor.
                          </span>
                        ) : (
                          <div className="audit-list">
                            {teacherCommitments.map((c) => (
                              <div key={c.id} className="audit-item">
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  <strong style={{ fontSize: 12.5 }}>{c.title}</strong>
                                  <span className="muted-text mono">
                                    {formatDaysShort(c.daysOfWeek)}
                                  </span>
                                </div>
                                <div className="inline-actions">
                                  <span className="code-badge">
                                    {c.startTime}–{c.endTime}
                                  </span>
                                  {c.hasPendingRequest && (
                                    <StatusBadge variant="warning">Alteração pendente</StatusBadge>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="swiss-accordion__footer">
                      <span className="muted-text">
                        {m.userId === currentUserId
                          ? 'Esta é a sua conta atual'
                          : isDirector
                            ? 'Inativar bloqueia o acesso apenas nesta escola'
                            : 'Controle de status exclusivo do diretor'}
                      </span>

                      {isDirector && m.userId !== currentUserId && (
                        <Button
                          variant={m.isActive ? 'danger' : 'primary'}
                          className="btn-sm"
                          onClick={() => void handleToggle(m)}
                        >
                          <Power size={13} />
                          {m.isActive ? 'Inativar conta' : 'Reativar conta'}
                        </Button>
                      )}
                    </div>
                  </AccordionItem>
                );
              })}
            </div>

            <PaginationBar
              totalItems={filtered.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="colaboradores"
            />
          </div>
        )}
      </section>
    </div>
  );
}
