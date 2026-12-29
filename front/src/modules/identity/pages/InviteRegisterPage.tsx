import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Eye, EyeOff, Loader2, Lock, Mail, User } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, BrandLogo, Button, InputField } from '@/shared/components/Primitives';
import { AuthBrandPanel } from '../components/AuthBrandPanel';
import { PasswordStrength } from '../components/PasswordStrength';
import { useAuth } from '../context/AuthContext';
import { authApi } from '../services/authApi';
import type { InviteDetailsResponse } from '../types/auth.types';
import './AuthPage.css';

interface InviteRegisterPageProps {
  token: string;
  onGoToLogin: () => void;
}

const ROLE_LABELS: Record<string, string> = {
  DIRECTOR: 'Diretor',
  SUPERVISOR: 'Supervisor',
  TEACHER: 'Professor',
};

export function InviteRegisterPage({ token, onGoToLogin }: InviteRegisterPageProps) {
  const { acceptInvite } = useAuth();

  const [invite, setInvite] = useState<InviteDetailsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingInvite, setIsLoadingInvite] = useState(true);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    async function load() {
      setIsLoadingInvite(true);
      setLoadError(null);
      try {
        const data = await authApi.inspectInvite(token);
        if (!active) return;
        setInvite(data);
        if (data.targetEmail) setEmail(data.targetEmail);
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof ApiClientError
            ? err.message
            : 'Não foi possível validar este link de convite.',
        );
      } finally {
        if (active) setIsLoadingInvite(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  function toggleSubject(subjectId: string) {
    setSelectedSubjectIds((prev) =>
      prev.includes(subjectId) ? prev.filter((id) => id !== subjectId) : [...prev, subjectId],
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const localErrors: Record<string, string> = {};
    if (fullName.trim().length < 3) localErrors.fullName = 'Informe seu nome completo.';
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      localErrors.email = 'Informe um e-mail válido.';
    }
    if (password.length < 8 || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      localErrors.password = 'Mínimo 8 caracteres, 1 maiúscula e 1 número.';
    }
    if (password !== confirmPassword) localErrors.confirmPassword = 'As senhas não coincidem.';
    if (!acceptedTerms) localErrors.acceptedTerms = 'Aceite os termos para prosseguir.';
    if (
      invite?.targetRole === 'TEACHER' &&
      invite.availableSubjects.length > 0 &&
      selectedSubjectIds.length === 0
    ) {
      localErrors.subjectIds = 'Selecione ao menos uma matéria que você leciona.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      await acceptInvite(token, {
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        confirmPassword,
        acceptedTerms,
        subjectIds: invite?.targetRole === 'TEACHER' ? selectedSubjectIds : undefined,
      });
      window.history.replaceState({}, '', '/');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'EMAIL_CONFIRMATION_REQUIRED') {
        setSuccessMessage(err.message);
      } else if (err instanceof ApiClientError) {
        setFormError(err.message);
        const mapped: Record<string, string> = {};
        for (const [key, messages] of Object.entries(err.fieldErrors)) {
          if (messages.length > 0) mapped[key] = messages[0];
        }
        setFieldErrors(mapped);
      } else {
        setFormError('Erro inesperado ao concluir o cadastro.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-layout">
      <AuthBrandPanel />

      <main className="auth-panel">
        <div className="auth-panel__inner">
          <div className="auth-mobile-brand">
            <BrandLogo tone="dark" />
          </div>

          {isLoadingInvite ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text-secondary)' }}>
              <Loader2 size={18} className="ui-spin" />
              <span>Validando convite...</span>
            </div>
          ) : loadError || !invite ? (
            <div className="auth-form">
              <header className="auth-header">
                <h2 className="auth-header__title">Convite indisponível</h2>
              </header>
              <Alert variant="error">{loadError ?? 'Link de convite inválido.'}</Alert>
              <Button variant="secondary" fullWidth onClick={onGoToLogin}>
                Voltar para o login
              </Button>
            </div>
          ) : (
            <>
              <header className="auth-header">
                <h2 className="auth-header__title">Cadastro por convite</h2>
                <p className="auth-header__subtitle">
                  Complete seus dados para acessar sua escola.
                </p>
              </header>

              <div className="invite-banner">
                <Building2 size={16} aria-hidden="true" />
                <div>
                  <strong>{invite.schoolName}</strong>
                  <span>Perfil: {ROLE_LABELS[invite.targetRole] ?? invite.targetRole}</span>
                </div>
              </div>

              <form className="auth-form" onSubmit={handleSubmit} noValidate>
                {successMessage && <Alert variant="success">{successMessage}</Alert>}
                {formError && <Alert variant="error">{formError}</Alert>}

                <InputField
                  id="inv-name"
                  type="text"
                  label="Nome completo"
                  placeholder="Seu nome"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  error={fieldErrors.fullName}
                  leftIcon={<User size={16} />}
                  required
                />

                <InputField
                  id="inv-email"
                  type="email"
                  label="E-mail"
                  placeholder="nome@escola.edu.br"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={Boolean(invite.targetEmail)}
                  error={fieldErrors.email}
                  leftIcon={<Mail size={16} />}
                  required
                />

                {invite.targetRole === 'TEACHER' && (
                  <div className="ui-field">
                    <span className="ui-label">Matérias que você leciona</span>
                    {invite.availableSubjects.length === 0 ? (
                      <Alert variant="info">
                        A escola ainda não cadastrou matérias disponíveis. Contate a direção ou
                        supervisão para cadastrar as matérias antes de concluir seu cadastro.
                      </Alert>
                    ) : (
                      <div className="subject-chips">
                        {invite.availableSubjects.map((sub) => {
                          const selected = selectedSubjectIds.includes(sub.id);
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              className={`subject-chip ${selected ? 'is-selected' : ''}`}
                              onClick={() => toggleSubject(sub.id)}
                            >
                              {sub.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {fieldErrors.subjectIds && (
                      <span className="ui-field-error" role="alert">
                        {fieldErrors.subjectIds}
                      </span>
                    )}
                  </div>
                )}

                <div>
                  <InputField
                    id="inv-password"
                    type={showPassword ? 'text' : 'password'}
                    label="Senha"
                    placeholder="Crie uma senha"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    error={fieldErrors.password}
                    leftIcon={<Lock size={16} />}
                    rightAction={
                      <button
                        type="button"
                        className="ui-input-action"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    }
                    required
                  />
                  <PasswordStrength password={password} />
                </div>

                <InputField
                  id="inv-confirm"
                  type={showConfirmPassword ? 'text' : 'password'}
                  label="Confirmar senha"
                  placeholder="Repita a senha"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  error={fieldErrors.confirmPassword}
                  leftIcon={<Lock size={16} />}
                  rightAction={
                    <button
                      type="button"
                      className="ui-input-action"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Ocultar confirmação' : 'Mostrar confirmação'}
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  }
                  required
                />

                <div>
                  <label className="auth-checkbox auth-checkbox--top">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                    />
                    <span>Aceito os termos de uso e a política de privacidade (LGPD).</span>
                  </label>
                  {fieldErrors.acceptedTerms && (
                    <span className="ui-field-error" style={{ display: 'block', marginTop: 4 }} role="alert">
                      {fieldErrors.acceptedTerms}
                    </span>
                  )}
                </div>

                <Button type="submit" fullWidth isLoading={isSubmitting}>
                  {isSubmitting ? 'Concluindo cadastro...' : 'Concluir cadastro'}
                </Button>

                <p className="auth-switch-note">
                  Já possui acesso?{' '}
                  <button type="button" className="auth-link-btn" onClick={onGoToLogin}>
                    Ir para login
                  </button>
                </p>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
