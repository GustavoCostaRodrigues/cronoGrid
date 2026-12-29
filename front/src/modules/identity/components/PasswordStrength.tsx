import { Check, Circle } from 'lucide-react';

interface PasswordStrengthProps {
  password: string;
}

export function PasswordStrength({ password }: PasswordStrengthProps) {
  const rules = [
    { label: 'Mínimo 8 caracteres', met: password.length >= 8 },
    { label: 'Letra maiúscula', met: /[A-Z]/.test(password) },
    { label: 'Número', met: /\d/.test(password) },
    { label: 'Símbolo especial (opcional)', met: /[^A-Za-z0-9]/.test(password) },
  ];

  const score = rules.filter((r) => r.met).length;
  const level =
    password.length === 0
      ? { label: '', color: '#e2e8f0' }
      : score <= 1
        ? { label: 'Fraca', color: '#dc2626' }
        : score === 2
          ? { label: 'Regular', color: '#d97706' }
          : score === 3
            ? { label: 'Boa', color: '#2563eb' }
            : { label: 'Forte', color: '#15803d' };

  if (!password) return null;

  return (
    <div className="pwd-strength" aria-live="polite">
      <div className="pwd-strength__header">
        <div className="pwd-strength__bars">
          {[1, 2, 3, 4].map((idx) => (
            <span
              key={idx}
              className="pwd-strength__bar"
              style={{ backgroundColor: idx <= score ? level.color : '#e2e8f0' }}
            />
          ))}
        </div>
        <span className="pwd-strength__label" style={{ color: level.color }}>
          {level.label}
        </span>
      </div>

      <ul className="pwd-strength__rules">
        {rules.slice(0, 3).map((rule) => (
          <li key={rule.label} className={rule.met ? 'is-met' : ''}>
            {rule.met ? <Check size={12} aria-hidden="true" /> : <Circle size={10} aria-hidden="true" />}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
