import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, GraduationCap, Link2, Users } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert } from '@/shared/components/Primitives';
import { SkeletonBlock } from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';

interface OverviewPageProps {
  token: string;
  onNavigate: (path: string) => void;
}

export function OverviewPage({ token, onNavigate }: OverviewPageProps) {
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState({
    classGroups: 0,
    subjects: 0,
    activeMembers: 0,
    activeInvites: 0,
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [groups, subjects, members, invites] = await Promise.all([
          authApi.listClassGroups(token).catch(() => []),
          authApi.listSubjects(token),
          authApi.listSchoolMembers(token),
          authApi.listSchoolInvites(token),
        ]);
        if (!active) return;
        setCounts({
          classGroups: groups.length,
          subjects: subjects.length,
          activeMembers: members.filter((m) => m.isActive).length,
          activeInvites: invites.filter((i) => i.isUsable).length,
        });
      } catch (err) {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar resumo.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const kpis = [
    {
      label: 'Turmas ativas',
      value: counts.classGroups,
      hint: 'Horários e matriz curricular',
      path: '/turmas',
      icon: GraduationCap,
    },
    {
      label: 'Matérias',
      value: counts.subjects,
      hint: 'Disciplinas e docentes vinculados',
      path: '/materias',
      icon: BookOpen,
    },
    {
      label: 'Equipe ativa',
      value: counts.activeMembers,
      hint: 'Direção, supervisão e professores',
      path: '/colaboradores',
      icon: Users,
    },
    {
      label: 'Convites ativos',
      value: counts.activeInvites,
      hint: 'Links abertos e auditoria',
      path: '/convites',
      icon: Link2,
    },
  ];

  return (
    <div className="page-stack">
      {error && <Alert variant="error">{error}</Alert>}

      {/* Faixa de KPIs Unificada (Modern Swiss Clean: 1 border 8px + 1px hairlines verticais) */}
      <section className="swiss-kpi-strip" aria-label="Indicadores da escola">
        {kpis.map((item, index) => {
          const Icon = item.icon;
          return (
            <div key={item.path} style={{ display: 'contents' }}>
              {index > 0 && <div className="swiss-kpi-divider" aria-hidden="true" />}
              <button type="button" className="swiss-kpi-cell" onClick={() => onNavigate(item.path)}>
                <div className="swiss-kpi-cell__head">
                  <span className="eyebrow">{item.label}</span>
                  <Icon size={15} aria-hidden="true" />
                </div>
                {loading ? (
                  <SkeletonBlock width={48} height={28} />
                ) : (
                  <span className="swiss-kpi-cell__value swiss-reveal">{item.value}</span>
                )}
                <span className="swiss-kpi-cell__sub">{item.hint}</span>
              </button>
            </div>
          );
        })}
      </section>

      {/* Fluxo operacional */}
      <section className="page-card">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Fluxo de implantação</span>
            <h2 className="page-card__title" style={{ marginTop: 3 }}>
              Configuração da unidade escolar
            </h2>
          </div>
        </div>

        <div className="cards-grid">
          <div className="entity-card">
            <div className="entity-card__head">
              <div>
                <span className="eyebrow">Etapa 01</span>
                <h3 style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600 }}>Cadastrar matérias</h3>
              </div>
              <span className="code-badge">{counts.subjects}</span>
            </div>
            <p className="muted-text" style={{ margin: 0 }}>
              Cadastre as disciplinas da escola antes de convidar professores para que eles escolham
              o que lecionam durante o cadastro.
            </p>
            <div>
              <button type="button" className="auth-link-btn" onClick={() => onNavigate('/materias')}>
                Abrir Matérias <ArrowRight size={13} style={{ verticalAlign: 'middle' }} />
              </button>
            </div>
          </div>

          <div className="entity-card">
            <div className="entity-card__head">
              <div>
                <span className="eyebrow">Etapa 02</span>
                <h3 style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600 }}>Convidar equipe</h3>
              </div>
              <span className="code-badge">{counts.activeInvites}</span>
            </div>
            <p className="muted-text" style={{ margin: 0 }}>
              Emita links de convite para supervisores e professores e acompanhe quem utilizou cada
              link pela tabela de auditoria.
            </p>
            <div>
              <button type="button" className="auth-link-btn" onClick={() => onNavigate('/convites')}>
                Abrir Links de Convite <ArrowRight size={13} style={{ verticalAlign: 'middle' }} />
              </button>
            </div>
          </div>

          <div className="entity-card">
            <div className="entity-card__head">
              <div>
                <span className="eyebrow">Etapa 03</span>
                <h3 style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600 }}>Estruturar turmas</h3>
              </div>
              <span className="code-badge">{counts.classGroups}</span>
            </div>
            <p className="muted-text" style={{ margin: 0 }}>
              Defina horário padrão, intervalos, dias extraordinários, duração de aula e matérias de
              cada turma.
            </p>
            <div>
              <button type="button" className="auth-link-btn" onClick={() => onNavigate('/turmas')}>
                Abrir Turmas <ArrowRight size={13} style={{ verticalAlign: 'middle' }} />
              </button>
            </div>
          </div>

          <div className="entity-card">
            <div className="entity-card__head">
              <div>
                <span className="eyebrow">Etapa 04</span>
                <h3 style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600 }}>Gerar grades horárias</h3>
              </div>
              <span className="code-badge">CP-SAT</span>
            </div>
            <p className="muted-text" style={{ margin: 0 }}>
              Gere automaticamente os horários das turmas sem choques de professores, respeitando
              compromissos e o limite de 2 aulas seguidas.
            </p>
            <div>
              <button type="button" className="auth-link-btn" onClick={() => onNavigate('/grades')}>
                Abrir Grades Horárias <ArrowRight size={13} style={{ verticalAlign: 'middle' }} />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
