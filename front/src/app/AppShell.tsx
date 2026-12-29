import { useState, type ReactNode } from 'react';
import {
  BookOpen,
  Building2,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  GraduationCap,
  LayoutDashboard,
  Link2,
  LogOut,
  Moon,
  Sun,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useTheme } from '@/shared/context/ThemeContext';
import { useAuth } from '@/modules/identity/context/AuthContext';
import appLogo from '@/assets/app-logo.png';
import './AppShell.css';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  section: string;
}

const ROLE_LABELS: Record<string, string> = {
  PLATFORM_ADMIN: 'Administrador',
  DIRECTOR: 'Diretor',
  SUPERVISOR: 'Supervisor',
  TEACHER: 'Professor',
};

export function getNavItemsForRole(isPlatformAdmin: boolean, role: string): NavItem[] {
  if (isPlatformAdmin) {
    return [{ path: '/escolas', label: 'Escolas', icon: Building2, section: 'Plataforma' }];
  }

  if (role === 'DIRECTOR' || role === 'SUPERVISOR') {
    return [
      { path: '/', label: 'Visão Geral', icon: LayoutDashboard, section: 'Meu Espaço' },
      { path: '/grades', label: 'Grades Horárias', icon: CalendarRange, section: 'Gestão' },
      { path: '/impedimentos', label: 'Impedimentos', icon: ClipboardCheck, section: 'Gestão' },
      { path: '/turmas', label: 'Turmas', icon: GraduationCap, section: 'Gestão' },
      { path: '/materias', label: 'Matérias', icon: BookOpen, section: 'Gestão' },
      { path: '/convites', label: 'Links de Convite', icon: Link2, section: 'Gestão' },
      { path: '/colaboradores', label: 'Colaboradores', icon: Users, section: 'Gestão' },
    ];
  }

  return [
    { path: '/minhas-materias', label: 'Minhas Matérias', icon: BookOpen, section: 'Meu Espaço' },
    { path: '/impedimentos', label: 'Meus Impedimentos', icon: Clock, section: 'Meu Espaço' },
    { path: '/grades', label: 'Grades Horárias', icon: CalendarRange, section: 'Escola' },
    { path: '/turmas', label: 'Turmas', icon: GraduationCap, section: 'Escola' },
  ];
}

interface AppShellProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AppShell({
  currentPath,
  onNavigate,
  title,
  subtitle,
  headerActions,
  children,
}: AppShellProps) {
  const { user, tenant, availableTenants, switchTenant, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);

  if (!user) return null;

  const navItems = getNavItemsForRole(user.isPlatformAdmin, user.role);
  const sections = Array.from(new Set(navItems.map((i) => i.section)));

  return (
    <div className={`swiss-shell ${collapsed ? 'is-collapsed' : ''}`}>
      <aside className={`swiss-drawer ${collapsed ? 'is-collapsed' : ''}`}>
        {/* 64px header — App Logo + user name/role + subtle chevron (aligned 1:1 with Top Bar) */}
        <div className="swiss-drawer__header">
          <div className="swiss-drawer__profile">
            <img
              src={appLogo}
              alt="ScheduleApp"
              title="ScheduleApp"
              className="swiss-drawer__logo-img"
            />
            {!collapsed && (
              <div className="swiss-drawer__identity">
                <strong className="swiss-drawer__user-name">{user.fullName}</strong>
                <span className="swiss-drawer__user-role">
                  {ROLE_LABELS[user.role] ?? user.role}
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="swiss-drawer__collapse-btn"
            onClick={() => setCollapsed((prev) => !prev)}
            title={collapsed ? 'Expandir menu' : 'Recolher menu'}
            aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        {/* Multi-school switcher (shown only when user belongs to >1 school and drawer expanded) */}
        {!collapsed && tenant && availableTenants.length > 1 && (
          <div className="swiss-drawer__tenant-switch">
            <select
              className="swiss-context-select"
              value={tenant.id}
              onChange={(e) => void switchTenant(e.target.value)}
              aria-label="Alternar escola"
            >
              {availableTenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({ROLE_LABELS[t.role] ?? t.role})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Navigation Groups */}
        <nav className="swiss-nav" aria-label="Navegação principal">
          {sections.map((section, sectionIdx) => (
            <div key={section} className="swiss-nav__group">
              {!collapsed ? (
                <span className="eyebrow swiss-nav__label">{section}</span>
              ) : (
                sectionIdx > 0 && <span className="swiss-nav__collapsed-divider" aria-hidden="true" />
              )}

              {navItems
                .filter((item) => item.section === section)
                .map((item) => {
                  const Icon = item.icon;
                  const active = currentPath === item.path;
                  return (
                    <div
                      key={item.path}
                      className={`swiss-nav__row ${active ? 'is-active' : ''} ${collapsed ? 'is-collapsed' : ''}`}
                    >
                      {active && <span className="swiss-nav__indicator" aria-hidden="true" />}
                      <button
                        type="button"
                        title={collapsed ? item.label : undefined}
                        className={`swiss-nav__item ${active ? 'is-active' : ''} ${collapsed ? 'is-square' : ''}`}
                        onClick={() => onNavigate(item.path)}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
                        {!collapsed && <span>{item.label}</span>}
                      </button>
                    </div>
                  );
                })}
            </div>
          ))}
        </nav>

        {/* Footer matching reference: Theme Pill + Sair + Sistema online */}
        <div className="swiss-drawer__footer">
          <button
            type="button"
            className={`swiss-theme-pill ${collapsed ? 'is-square' : ''}`}
            onClick={toggleTheme}
            title={theme === 'light' ? 'Alternar para Modo Escuro' : 'Alternar para Modo Claro'}
          >
            {theme === 'light' ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
            {!collapsed && <span>{theme === 'light' ? 'Modo Claro' : 'Modo Escuro'}</span>}
          </button>

          <button
            type="button"
            className={`swiss-footer-link ${collapsed ? 'is-square' : ''}`}
            onClick={logout}
            title="Sair"
          >
            <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
            {!collapsed && <span>Sair</span>}
          </button>

          {!collapsed && (
            <div className="swiss-online-status">
              <span className="swiss-online-status__dot" aria-hidden="true" />
              <span>Sistema online</span>
            </div>
          )}
        </div>
      </aside>

      <div className="swiss-content-col">
        {/* 64px Top Bar — aligned 1:1 with Drawer Header */}
        <header className="swiss-topbar">
          <div className="swiss-topbar__left">
            <h1 className="swiss-topbar__title">{title}</h1>
            {subtitle && (
              <>
                <span className="swiss-topbar__divider" aria-hidden="true" />
                <p className="swiss-topbar__subtitle">{subtitle}</p>
              </>
            )}
          </div>

          {headerActions && <div className="swiss-topbar__right">{headerActions}</div>}
        </header>

        <main className="swiss-main">{children}</main>
      </div>
    </div>
  );
}
