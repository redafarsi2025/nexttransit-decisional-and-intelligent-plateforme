'use client';
// Mon compte : qui est connecté, l'entreprise active, le second facteur et la déconnexion.
import type { MeResponse, RecoveryCodesResponse, SecondFactorSetupResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { Link, useRouter } from '../i18n/navigation';
import { get, post } from '../lib/api';
import type { Failure } from '../lib/api';
import { canHold, forgetPerson, recognise, unsentOf } from '../lib/field-store';
import { card } from './card';
import { AccountLanguages } from './account-languages';
import { Field, Problem, Submit, useSubmit } from './form';
import { QrCode } from './qr-code';

export function AccountPanel() {
  const t = useTranslations('Auth.account');
  const router = useRouter();
  const page = useLocale();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** Saisies du téléphone que la déconnexion effacerait, et le bouton choisi. */
  const [unsent, setUnsent] = useState<{ count: number; everywhere: boolean } | null>(null);
  // Seule une session absente renvoie à la connexion ; une panne du réseau ou de l'API s'affiche.
  const load = useCallback(async () => {
    const answer = await get<MeResponse>('/me');
    if (answer.ok) {
      if (canHold()) void recognise(answer.data);
      setMe(answer.data);
      setFailure(null);
    } else if (answer.status === 401) router.replace('/login');
    else setFailure(answer.error);
  }, [router]);
  useEffect(() => {
    void load();
  }, [load]);

  // Une fois connecté, la page suit la langue du compte, pas celle de l'adresse (§31.3).
  const elsewhere = me !== null && me.locale !== page;
  useEffect(() => {
    if (me && elsewhere) router.replace('/account', { locale: me.locale });
  }, [me, elsewhere, router]);

  if (!me || elsewhere) return failure ? <Problem error={failure} /> : <p role="status">{t('loading')}</p>;
  const company = me.tenants.find(({ tenantId }) => tenantId === me.active?.tenantId);
  const leave = async (everywhere: boolean) => {
    // La session d'abord : hors réseau, elle reste ouverte, et rien ne s'efface pour rien.
    const answer = await post(everywhere ? '/session/close-all' : '/session/close');
    if (!answer.ok && answer.status !== 401) {
      setFailure(answer.error);
      return;
    }
    if (canHold()) await forgetPerson(me.email);
    router.replace('/login');
  };
  const askToLeave = (everywhere: boolean) => () => {
    void (canHold() ? unsentOf(me.email) : Promise.resolve(0)).then((count) => {
      if (count > 0) setUnsent({ count, everywhere });
      else void leave(everywhere);
    });
  };
  return (
    <div className="stack">
      <p>
        <bdi>{t('signedInAs', { name: me.displayName, email: me.email })}</bdi>
      </p>
      {/* Sans second facteur, l'entreprise reste fermée : l'encadré du second facteur le dit. */}
      {!me.secondFactor.required && <p>{company ? t('company', { name: company.tenantName }) : t('noCompany')}</p>}
      {/* Un accès support n'a pas d'appartenance : ni langue à lui chez le client, ni droit sur la sienne. */}
      {me.active && company && (
        <p>
          <Link href="/assets">{t('openFleet')}</Link>
        </p>
      )}
      {me.active && company && <AccountLanguages active={me.active} onChange={load} />}
      <SecondFactor me={me} onChange={load} />
      {failure && <Problem error={failure} />}
      {unsent && (
        <div className="notice" role="alert">
          <p>{t('unsent', { count: unsent.count })}</p>
          <div className="actions">
            <Link href="/field?view=sent">{t('unsentSee')}</Link>
            <button type="button" className="danger" onClick={() => { void leave(unsent.everywhere); }}>
              {t('unsentLeave')}
            </button>
          </div>
        </div>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={askToLeave(false)}>
          {t('logout')}
        </button>
        <button type="button" className="secondary" onClick={askToLeave(true)}>
          {t('logoutAll')}
        </button>
      </div>
    </div>
  );
}

function SecondFactor({ me, onChange }: { me: MeResponse; onChange: () => Promise<void> }) {
  const t = useTranslations('Auth.account.factor');
  const [setup, setSetup] = useState<SecondFactorSetupResponse | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, run } = useSubmit();
  const reset = () => {
    setPassword('');
    setCode('');
  };

  if (codes) {
    return (
      <section {...card('evidence')} aria-labelledby="factor-title">
        <h2 id="factor-title">{t('codesTitle')}</h2>
        <p>{t('codesHelp')}</p>
        <ul className="codes" dir="ltr">
          {codes.map((one) => (
            <li key={one}>
              <code>{one}</code>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            setCodes(null);
            void onChange();
          }}
        >
          {t('codesDone')}
        </button>
      </section>
    );
  }

  return (
    <section {...card('evidence')} aria-labelledby="factor-title">
      <h2 id="factor-title">{t('title')}</h2>
      {me.secondFactor.required && (
        <p className="notice" role="alert">
          {t('required')}
        </p>
      )}
      {me.secondFactor.enabled ? (
        <form
          onSubmit={run(() => post('/me/second-factor/remove', { password, code }), (answer) => {
            if (answer.ok) {
              reset();
              void onChange();
            }
            return undefined;
          })}
        >
          <p>{t('on')}</p>
          <p>{t('removeHelp')}</p>
          <Field name="currentPassword" value={password} onChange={setPassword} />
          <Field name="code" value={code} onChange={setCode} />
          <Problem error={error} />
          <Submit busy={busy}>{t('removeSubmit')}</Submit>
        </form>
      ) : setup ? (
        <form
          onSubmit={run(() => post<RecoveryCodesResponse>('/me/second-factor/confirm', { password, code }), (answer) => {
            if (answer.ok) {
              reset();
              setSetup(null);
              setCodes(answer.data.recoveryCodes);
            }
            return undefined;
          })}
        >
          <p>{t('stepApp')}</p>
          <QrCode value={setup.uri} label={t('qrLabel')} />
          <p>{t('manual')}</p>
          <p className="secret" dir="ltr">
            <code>{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
          </p>
          <p>
            <a href={setup.uri}>{t('openApp')}</a>
          </p>
          <p>{t('stepConfirm')}</p>
          <Field name="currentPassword" value={password} onChange={setPassword} />
          <Field name="code" value={code} onChange={setCode} />
          <Problem error={error} />
          <Submit busy={busy}>{t('confirm')}</Submit>
        </form>
      ) : (
        <form
          onSubmit={run(() => post<SecondFactorSetupResponse>('/me/second-factor/setup'), (answer) => {
            if (answer.ok) setSetup(answer.data);
            return undefined;
          })}
        >
          <p>{t('off')}</p>
          <Problem error={error} />
          <Submit busy={busy}>{t('start')}</Submit>
        </form>
      )}
    </section>
  );
}
