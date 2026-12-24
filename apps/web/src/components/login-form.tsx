'use client';
// Connexion en deux temps : le mot de passe, puis le code du second facteur s'il est actif.
import { secondFactorCodeLength } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { post } from '../lib/api';
import { Field, Problem, Submit, useSubmit } from './form';

export function LoginForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('Auth.login');
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, setError, run } = useSubmit();

  if (step === 'code') {
    return (
      <form
        onSubmit={run(
          () => post('/session/second-factor', { code }),
          (answer) => {
            if (answer.ok) onDone();
            // La session en attente a expiré : il faut redonner le mot de passe.
            if (!answer.ok && answer.error === 'unauthenticated') {
              setStep('password');
              setCode('');
              setError('unauthenticated');
              return true;
            }
            return undefined;
          },
        )}
      >
        <h2>{t('codeTitle')}</h2>
        <p>{t('codeHelp', { digits: secondFactorCodeLength.min })}</p>
        <Field name="code" value={code} onChange={setCode} />
        <Problem error={error} />
        <Submit busy={busy}>{t('codeSubmit')}</Submit>
        <button
          type="button"
          className="link"
          onClick={() => {
            setStep('password');
            setCode('');
          }}
        >
          {t('restart')}
        </button>
      </form>
    );
  }

  return (
    <form
      onSubmit={run(
        () => post<{ next: 'second_factor' } | null>('/session/open', { email, password }),
        (answer) => {
          if (!answer.ok) return undefined;
          setPassword('');
          if (answer.status === 202) setStep('code');
          else onDone();
          return undefined;
        },
      )}
    >
      <Field name="email" value={email} onChange={setEmail} />
      <Field name="password" value={password} onChange={setPassword} />
      <Problem error={error} />
      <Submit busy={busy}>{t('submit')}</Submit>
    </form>
  );
}
