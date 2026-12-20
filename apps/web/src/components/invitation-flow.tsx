'use client';
// Accepter une invitation : sans compte, on en crée un ; avec un compte, on se connecte d'abord.
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../i18n/navigation';
import { post } from '../lib/api';
import { Field, Problem, Submit, useSubmit } from './form';
import { useLinkToken } from './link-token';
import { LoginForm } from './login-form';

type Stage = 'start' | 'account' | 'login' | 'accepted';

export function InvitationFlow() {
  const token = useLinkToken();
  const t = useTranslations('Auth.invitation');
  if (token === undefined) return null;
  if (!token) return <p role="alert">{t('missing')}</p>;
  return <Acceptance token={token} />;
}

function Acceptance({ token }: { token: string }) {
  const t = useTranslations('Auth.invitation');
  const [stage, setStage] = useState<Stage>('start');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useSubmit();

  const accept = (account?: { displayName: string; password: string }) =>
    run(() => post('/invitations/accept', { token, ...(account && { account }) }), (answer) => {
      if (answer.ok) {
        setPassword('');
        setStage('accepted');
        history.replaceState(null, '', location.pathname);
        return undefined;
      }
      if (answer.error === 'account_required') {
        setStage('account');
        return true;
      }
      if (answer.error === 'login_required') {
        setStage('login');
        return true;
      }
      return undefined;
    });

  if (stage === 'accepted') {
    return (
      <div role="status">
        <p>{t('accepted')}</p>
        <Link href="/account">{t('goAccount')}</Link>
      </div>
    );
  }
  if (stage === 'login') {
    return (
      <div>
        <p>{t('needLogin')}</p>
        <LoginForm
          onDone={() => {
            setError(null);
            accept()();
          }}
        />
        <Problem error={error} />
      </div>
    );
  }
  if (stage === 'account') {
    return (
      <form onSubmit={accept({ displayName, password })}>
        <p>{t('needAccount')}</p>
        <Field name="displayName" value={displayName} onChange={setDisplayName} />
        <Field name="newPassword" value={password} onChange={setPassword} />
        <Problem error={error} />
        <Submit busy={busy}>{t('createAndAccept')}</Submit>
      </form>
    );
  }
  return (
    <form onSubmit={accept()}>
      <p>{t('intro')}</p>
      <Problem error={error} />
      <Submit busy={busy}>{t('accept')}</Submit>
      {error === 'wrong_account' && (
        <button
          type="button"
          className="link"
          onClick={() => {
            void post('/session/close').then(() => {
              setError(null);
            });
          }}
        >
          {t('logout')}
        </button>
      )}
    </form>
  );
}
