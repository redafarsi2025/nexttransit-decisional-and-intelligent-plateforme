'use client';
// Mot de passe oublié : l'adresse d'abord ; le lien reçu ouvre le choix d'un nouveau mot de passe.
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../i18n/navigation';
import { post } from '../lib/api';
import { Field, Problem, Submit, useSubmit } from './form';
import { useLinkToken } from './link-token';

export function RecoveryFlow() {
  const token = useLinkToken();
  if (token === undefined) return null;
  return token ? <Completion token={token} /> : <Request />;
}

function Request() {
  const t = useTranslations('Auth.recovery');
  const locale = useLocale();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useSubmit();
  if (sent) return <p role="status">{t('sent')}</p>;
  return (
    <form onSubmit={run(() => post('/recovery/request', { email, locale }), (answer) => {
      setSent(answer.ok);
      return undefined;
    })}>
      <p>{t('intro')}</p>
      <Field name="email" value={email} onChange={setEmail} />
      <Problem error={error} />
      <Submit busy={busy}>{t('submit')}</Submit>
    </form>
  );
}

function Completion({ token }: { token: string }) {
  const t = useTranslations('Auth.recovery');
  const locale = useLocale();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run } = useSubmit();
  if (done) {
    return (
      <div role="status">
        <p>{t('done')}</p>
        <Link href="/login">{t('goLogin')}</Link>
      </div>
    );
  }
  return (
    <form onSubmit={run(() => post('/recovery/complete', { token, password, locale }), (answer) => {
      if (answer.ok) {
        setPassword('');
        setDone(true);
        history.replaceState(null, '', location.pathname);
      }
      return undefined;
    })}>
      <h2>{t('completeTitle')}</h2>
      <Field name="newPassword" value={password} onChange={setPassword} />
      <Problem error={error} />
      <Submit busy={busy}>{t('completeSubmit')}</Submit>
    </form>
  );
}
