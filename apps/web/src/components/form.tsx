'use client';
// Éléments communs des formulaires : champ avec son libellé, message d'erreur traduit, bouton.
import { passwordLength, secondFactorCodeLength, textLimits } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import type { Answer, Failure } from '../lib/api';

type FieldName = 'email' | 'password' | 'newPassword' | 'currentPassword' | 'displayName' | 'code' | 'companyName';
const inputs: Record<FieldName, { type: string; autoComplete: string; length?: { min: number; max: number } }> = {
  email: { type: 'email', autoComplete: 'email' },
  password: { type: 'password', autoComplete: 'current-password' },
  currentPassword: { type: 'password', autoComplete: 'current-password' },
  newPassword: { type: 'password', autoComplete: 'new-password', length: passwordLength },
  displayName: { type: 'text', autoComplete: 'name', length: { min: 1, max: textLimits.name } },
  companyName: { type: 'text', autoComplete: 'organization', length: { min: 1, max: textLimits.name } },
  code: { type: 'text', autoComplete: 'one-time-code', length: secondFactorCodeLength },
};

export function Field({ name, value, onChange }: { name: FieldName; value: string; onChange: (value: string) => void }) {
  const t = useTranslations('Auth');
  const id = useId();
  const { type, autoComplete, length } = inputs[name];
  const hint = name === 'newPassword' ? t('passwordHint', passwordLength) : null;
  return (
    <div className="field">
      <label htmlFor={id}>{t(`fields.${name}`)}</label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required
        dir={name === 'displayName' || name === 'companyName' ? 'auto' : 'ltr'}
        minLength={length?.min}
        maxLength={length?.max}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function Choice({
  name,
  value,
  options,
  onChange,
}: {
  name: 'country' | 'timezone' | 'currency';
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const t = useTranslations('Auth');
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{t(`fields.${name}`)}</label>
      <select
        id={id}
        name={name}
        required
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {/* Aucune valeur par défaut : la personne choisit. */}
        <option value="">{t('fields.choose')}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Problem({ error }: { error: Failure | null }) {
  const t = useTranslations('Auth.errors');
  if (!error) return null;
  return (
    <p className="problem" role="alert">
      {t(error)}
    </p>
  );
}

/** Un formulaire qui envoie une seule fois à la fois, et montre l'erreur de l'API. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const run =
    <T,>(send: () => Promise<Answer<T>>, onAnswer: (answer: Answer<T>) => boolean | undefined) =>
    (event?: SyntheticEvent) => {
      event?.preventDefault();
      if (busy) return;
      setBusy(true);
      setError(null);
      void send().then((answer) => {
        setBusy(false);
        // onAnswer rend true quand il a traité lui-même un refus.
        if (!onAnswer(answer) && !answer.ok) setError(answer.error);
      });
    };
  return { busy, error, setError, run };
}

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  const t = useTranslations('Auth');
  return (
    <button type="submit" disabled={busy} aria-busy={busy}>
      {busy ? t('working') : children}
    </button>
  );
}
