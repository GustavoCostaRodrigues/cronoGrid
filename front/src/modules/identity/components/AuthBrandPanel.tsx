import { useEffect, useState } from 'react';
import authClassroomBg from '@/assets/auth-classroom-bg.jpg';
import appLogo from '@/assets/app-logo.png';

function formatClock(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatDatePt(date: Date): string {
  const raw = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function AuthBrandPanel() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <aside
      className="auth-hero"
      style={{ backgroundImage: `url(${authClassroomBg})` }}
      aria-label="ScheduleApp — Sistema Corporativo"
    >
      <div className="auth-hero__overlay" aria-hidden="true" />

      <div className="auth-hero__layout">
        <div className="auth-hero__top">
          <span className="auth-hero__eyebrow">Sistema Corporativo</span>
        </div>

        <div className="auth-hero__center">
          <div className="auth-hero__logo-stage">
            <img src={appLogo} alt="ScheduleApp" className="auth-hero__logo-img" />

            <div className="auth-hero__brand-text">
              <span className="auth-hero__brand-name">ScheduleApp</span>
              <span className="auth-hero__brand-sub">Gestão de Grades Escolares</span>
              <span className="auth-hero__hairline" aria-hidden="true" />
              <p className="auth-hero__brand-tagline">
                Precisão e transparência na montagem de horários escolares sem conflitos.
              </p>
            </div>
          </div>
        </div>

        <footer className="auth-hero__footer">
          <div className="auth-hero__clock">
            <span className="mono auth-hero__time">{formatClock(now)}</span>
            <span className="auth-hero__clock-sep" aria-hidden="true" />
            <span className="auth-hero__date">{formatDatePt(now)}</span>
          </div>
          <div className="auth-hero__status">
            <span className="auth-hero__status-dot" aria-hidden="true" />
            <span>SCHEDULEAPP · ONLINE</span>
          </div>
        </footer>
      </div>
    </aside>
  );
}
