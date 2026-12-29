import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppShell } from '@/app/AppShell';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import { AuthProvider, useAuth } from '@/modules/identity/context/AuthContext';
import { AuthPage } from '@/modules/identity/pages/AuthPage';
import { InviteRegisterPage } from '@/modules/identity/pages/InviteRegisterPage';
import { PlatformSchoolsPage } from '@/modules/platform/pages/PlatformSchoolsPage';
import { OverviewPage } from '@/modules/dashboard/pages/OverviewPage';
import { ClassGroupsPage } from '@/modules/catalog/pages/ClassGroupsPage';
import { SubjectsPage } from '@/modules/catalog/pages/SubjectsPage';
import { InvitesPage } from '@/modules/access/pages/InvitesPage';
import { MembersPage } from '@/modules/access/pages/MembersPage';
import { TeacherSubjectsPage } from '@/modules/teacher/pages/TeacherSubjectsPage';
import { TeacherCommitmentsPage } from '@/modules/teacher/pages/TeacherCommitmentsPage';
import { SchedulesPage } from '@/modules/scheduling/pages/SchedulesPage';
import { ManagementCommitmentsPage } from '@/modules/scheduling/pages/ManagementCommitmentsPage';

function extractInviteToken(pathname: string): string | null {
  const match = pathname.match(/^\/convite\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function AuthenticatedRoutes({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate: (path: string) => void;
}) {
  const { user, tenant, accessToken, teacherSubjects } = useAuth();
  if (!user || !accessToken) return null;

  if (user.isPlatformAdmin) {
    return (
      <AppShell
        currentPath="/escolas"
        onNavigate={onNavigate}
        title="Escolas"
        subtitle="Cadastro institucional, status e emissão de convites de diretores"
      >
        <PlatformSchoolsPage token={accessToken} />
      </AppShell>
    );
  }

  const isDirector = user.role === 'DIRECTOR';
  const isManager = isDirector || user.role === 'SUPERVISOR';

  if (isManager) {
    if (pathname === '/grades') {
      return (
        <AppShell
          currentPath="/grades"
          onNavigate={onNavigate}
          title="Grades Horárias"
          subtitle="Geração automática e organização semanal das turmas"
        >
          <SchedulesPage
            token={accessToken}
            canManage
            schoolName={tenant?.name ?? 'Instituição'}
            onNavigate={onNavigate}
          />
        </AppShell>
      );
    }

    if (pathname === '/impedimentos') {
      return (
        <AppShell
          currentPath="/impedimentos"
          onNavigate={onNavigate}
          title="Impedimentos e Aprovações"
          subtitle="Solicitações de alteração de professores e horários indisponíveis da equipe"
        >
          <ManagementCommitmentsPage token={accessToken} />
        </AppShell>
      );
    }

    if (pathname === '/turmas') {
      return (
        <AppShell
          currentPath="/turmas"
          onNavigate={onNavigate}
          title="Turmas"
          subtitle="Horários padrão, extraordinários, intervalos e matriz curricular"
        >
          <ClassGroupsPage
            token={accessToken}
            canManage
            schoolName={tenant?.name ?? 'Instituição'}
          />
        </AppShell>
      );
    }

    if (pathname === '/materias') {
      return (
        <AppShell
          currentPath="/materias"
          onNavigate={onNavigate}
          title="Matérias"
          subtitle="Cadastro de disciplinas e professores vinculados"
        >
          <SubjectsPage token={accessToken} />
        </AppShell>
      );
    }

    if (pathname === '/convites') {
      return (
        <AppShell
          currentPath="/convites"
          onNavigate={onNavigate}
          title="Links de Convite"
          subtitle="Emissão de links e auditoria de cadastros realizados"
        >
          <InvitesPage token={accessToken} isDirector={isDirector} onNavigate={onNavigate} />
        </AppShell>
      );
    }

    if (pathname === '/colaboradores') {
      return (
        <AppShell
          currentPath="/colaboradores"
          onNavigate={onNavigate}
          title="Colaboradores"
          subtitle="Diretório da equipe e controle de acesso"
        >
          <MembersPage token={accessToken} isDirector={isDirector} currentUserId={user.id} />
        </AppShell>
      );
    }

    return (
      <AppShell
        currentPath="/"
        onNavigate={onNavigate}
        title="Visão Geral"
        subtitle={tenant?.name ?? 'Painel da instituição'}
      >
        <OverviewPage token={accessToken} onNavigate={onNavigate} />
      </AppShell>
    );
  }

  if (pathname === '/impedimentos') {
    return (
      <AppShell
        currentPath="/impedimentos"
        onNavigate={onNavigate}
        title="Meus Impedimentos"
        subtitle="Horários indisponíveis e solicitações de alteração"
      >
        <TeacherCommitmentsPage token={accessToken} />
      </AppShell>
    );
  }

  if (pathname === '/grades') {
    return (
      <AppShell
        currentPath="/grades"
        onNavigate={onNavigate}
        title="Grades Horárias"
        subtitle="Visualização das grades semanais da escola"
      >
        <SchedulesPage
          token={accessToken}
          canManage={false}
          schoolName={tenant?.name ?? 'Instituição'}
          onNavigate={onNavigate}
        />
      </AppShell>
    );
  }

  if (pathname === '/turmas') {
    return (
      <AppShell
        currentPath="/turmas"
        onNavigate={onNavigate}
        title="Turmas"
        subtitle="Visualização de horários e disciplinas"
      >
        <ClassGroupsPage
          token={accessToken}
          canManage={false}
          schoolName={tenant?.name ?? 'Instituição'}
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      currentPath="/minhas-materias"
      onNavigate={onNavigate}
      title="Minhas Matérias"
      subtitle={tenant?.name ?? 'Área do Professor'}
    >
      <TeacherSubjectsPage token={accessToken} subjects={teacherSubjects} />
    </AppShell>
  );
}

function AppRouter() {
  const { isAuthenticated, isInitializing } = useAuth();
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((target: string) => {
    if (window.location.pathname !== target) {
      window.history.pushState({}, '', target);
    }
    setPathname(target);
  }, []);

  const inviteToken = extractInviteToken(pathname);

  if (isInitializing) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          backgroundColor: 'var(--page-bg)',
          color: 'var(--text-secondary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 600 }}>
          <Loader2 size={16} className="ui-spin" />
          <span>Verificando sessão...</span>
        </div>
      </div>
    );
  }

  if (inviteToken && !isAuthenticated) {
    return <InviteRegisterPage token={inviteToken} onGoToLogin={() => navigate('/')} />;
  }

  return isAuthenticated ? (
    <AuthenticatedRoutes pathname={pathname} onNavigate={navigate} />
  ) : (
    <AuthPage />
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ThemeProvider>
  );
}
