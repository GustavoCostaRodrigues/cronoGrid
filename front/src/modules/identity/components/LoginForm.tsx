import { useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import { useAuth } from '../context/AuthContext';

export function LoginForm() {
  const { login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [showRecoveryHint, setShowRecoveryHint] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const localErrors: Record<string, string> = {};
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      localErrors.email = 'Informe um e-mail corporativo válido.';
    }
    if (!password) {
      localErrors.password = 'Informe sua senha.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      await login({
        email: email.trim(),
        password,
        rememberMe,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
        const mapped: Record<string, string> = {};
        for (const [key, messages] of Object.entries(err.fieldErrors)) {
          if (messages.length > 0) mapped[key] = messages[0];
        }
        setFieldErrors(mapped);
      } else {
        setFormError('Erro inesperado ao autenticar. Tente novamente.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      {formError && <Alert variant="error">{formError}</Alert>}

      {showRecoveryHint && (
        <Alert variant="info">
          Contate a direção da sua instituição para redefinir o acesso.
        </Alert>
      )}

      <InputField
        id="login-email"
        type="email"
        label="E-mail corporativo"
        placeholder="nome@escola.edu.br"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldErrors.email}
        required
      />

      <InputField
        id="login-password"
        type={showPassword ? 'text' : 'password'}
        label="Senha"
        placeholder="Digite sua senha"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldErrors.password}
        labelRight={
          <button
            type="button"
            className="auth-link-btn"
            onClick={() => setShowRecoveryHint((prev) => !prev)}
          >
            Esqueci a senha
          </button>
        }
        rightAction={
          <button
            type="button"
            className="ui-input-action"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        }
        required
      />

      <label className="auth-checkbox">
        <input
          type="checkbox"
          checked={rememberMe}
          onChange={(e) => setRememberMe(e.target.checked)}
        />
        <span>Manter conectado neste dispositivo</span>
      </label>

      <Button type="submit" fullWidth isLoading={isSubmitting} className="auth-submit-btn">
        {isSubmitting ? 'Entrando...' : 'Entrar'}
      </Button>
    </form>
  );
}
