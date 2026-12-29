import { BrandLogo } from '@/shared/components/Primitives';
import { AuthBrandPanel } from '../components/AuthBrandPanel';
import { LoginForm } from '../components/LoginForm';
import './AuthPage.css';

export function AuthPage() {
  return (
    <div className="auth-layout">
      <AuthBrandPanel />

      <main className="auth-panel">
        <div className="auth-panel__inner">
          <div className="auth-mobile-brand">
            <BrandLogo tone="adaptive" />
          </div>

          <header className="auth-header">
            <span className="eyebrow">Autenticação</span>
            <h2 className="auth-header__title">Acesse sua conta</h2>
            <p className="auth-header__subtitle">
              Informe suas credenciais corporativas para continuar.
            </p>
          </header>

          <LoginForm />
        </div>

        <footer className="auth-panel__footer">
          Acesso restrito a colaboradores autorizados.
        </footer>
      </main>
    </div>
  );
}
