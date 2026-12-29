import type { InputHTMLAttributes, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import appLogo from '@/assets/app-logo.png';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  fullWidth?: boolean;
  isLoading?: boolean;
}

export function Button({
  variant = 'primary',
  fullWidth = false,
  isLoading = false,
  disabled,
  children,
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      className={`ui-btn ui-btn--${variant} ${fullWidth ? 'ui-btn--full' : ''} ${className}`.trim()}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading && <Loader2 size={14} className="ui-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

interface InputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  leftIcon?: ReactNode;
  rightAction?: ReactNode;
  labelRight?: ReactNode;
}

export function InputField({
  id,
  label,
  error,
  hint,
  leftIcon,
  rightAction,
  labelRight,
  className = '',
  ...props
}: InputFieldProps) {
  const inputClasses = [
    'ui-input',
    leftIcon ? 'ui-input--with-left-icon' : '',
    rightAction ? 'ui-input--with-right-action' : '',
    error ? 'ui-input--error' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="ui-field">
      <div className="ui-label-row">
        <label htmlFor={id} className="ui-label">
          {label}
        </label>
        {labelRight}
      </div>

      <div className="ui-input-wrap">
        {leftIcon && <span className="ui-input-icon" aria-hidden="true">{leftIcon}</span>}
        <input
          id={id}
          className={inputClasses}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          {...props}
        />
        {rightAction}
      </div>

      {error ? (
        <span id={`${id}-error`} className="ui-field-error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="ui-field-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

interface AlertProps {
  variant?: 'error' | 'info' | 'success';
  children: ReactNode;
}

export function Alert({ variant = 'info', children }: AlertProps) {
  const Icon = variant === 'error' ? AlertCircle : variant === 'success' ? CheckCircle2 : Info;
  return (
    <div className={`ui-alert ui-alert--${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      <Icon size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

interface BrandLogoProps {
  tone?: 'light' | 'dark' | 'adaptive';
  compact?: boolean;
}

export function BrandLogo({ tone = 'adaptive', compact = false }: BrandLogoProps) {
  const textColor =
    tone === 'light' ? '#FAFAFA' : tone === 'dark' ? '#09090B' : 'var(--text-primary)';
  const subColor =
    tone === 'light' ? 'rgba(250, 250, 250, 0.72)' : 'var(--text-muted)';

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <img
        src={appLogo}
        alt="ScheduleApp"
        style={{
          width: 34,
          height: 34,
          objectFit: 'contain',
          display: 'block',
          flexShrink: 0,
          filter: 'drop-shadow(0 3px 6px rgba(0, 0, 0, 0.18))',
        }}
      />
      {!compact && (
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15, minWidth: 0 }}>
          <span
            style={{
              fontSize: 14,
              fontWeight: 600,
              letterSpacing: '-0.015em',
              color: textColor,
              whiteSpace: 'nowrap',
            }}
          >
            ScheduleApp
          </span>
          <span style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: subColor }}>
            Grades Escolares
          </span>
        </div>
      )}
    </div>
  );
}
