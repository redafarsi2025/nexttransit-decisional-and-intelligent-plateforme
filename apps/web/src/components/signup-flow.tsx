'use client';
// Inscription : l'adresse d'abord ; le lien reçu ouvre le choix du compte et de l'entreprise.
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Link } from '../i18n/navigation';
import { post } from '../lib/api';
import { Choice, Field, Problem, Submit, useSubmit } from './form';
import { useLinkToken } from './link-token';

export function SignupFlow() {
  const token = useLinkToken();
  if (token === undefined) return null;
  return token ? <Completion token={token} /> : <Request />;
}

function Request() {
  const t = useTranslations('Auth.signup');
  const locale = useLocale();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useSubmit();
  if (sent) return <p role="status">{t('sent')}</p>;
  return (
    <form onSubmit={run(() => post('/signup/request', { email, locale }), (answer) => {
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

/** Le fuseau est vérifié par la base sur la même liste de régions. */
const timezonePattern = /^(UTC$|(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/)/;
const letters = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));

/** Pays, fuseaux et devises des listes d'ICU, nommés dans la langue de la page. */
function useReferenceLists(locale: string) {
  return useMemo(() => {
    const sort = (list: { value: string; label: string }[]) =>
      list.sort((a, b) => a.label.localeCompare(b.label, locale));
    const regions = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
    const codes = letters.flatMap((first) => letters.map((second) => first + second));
    const countries = codes.flatMap((code) => {
      const label = code === 'ZZ' ? undefined : regions.of(code);
      return label ? [{ value: code, label }] : [];
    });
    const currencyNames = new Intl.DisplayNames([locale], { type: 'currency' });
    const currencies = Intl.supportedValuesOf('currency').map((code) => ({
      value: code,
      label: `${currencyNames.of(code) ?? code} (${code})`,
    }));
    const timezones = Intl.supportedValuesOf('timeZone')
      .filter((zone) => timezonePattern.test(zone))
      .map((zone) => ({ value: zone, label: zone }));
    return { countries: sort(countries), currencies: sort(currencies), timezones };
  }, [locale]);
}

function Completion({ token }: { token: string }) {
  const t = useTranslations('Auth.signup');
  const locale = useLocale();
  const lists = useReferenceLists(locale);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [countryCode, setCountry] = useState('');
  const [timezone, setTimezone] = useState('');
  const [currency, setCurrency] = useState('');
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
  const body = {
    token,
    account: { displayName, password },
    organization: { name, countryCode, timezone, currency },
  };
  return (
    <form onSubmit={run(() => post('/signup/complete', body), (answer) => {
      if (answer.ok) {
        setPassword('');
        setDone(true);
        history.replaceState(null, '', location.pathname); // le jeton est usé : il quitte la barre d'adresse
      }
      return undefined;
    })}>
      <h2>{t('completeTitle')}</h2>
      <fieldset>
        <legend>{t('person')}</legend>
        <Field name="displayName" value={displayName} onChange={setDisplayName} />
        <Field name="newPassword" value={password} onChange={setPassword} />
      </fieldset>
      <fieldset>
        <legend>{t('organization')}</legend>
        <Field name="companyName" value={name} onChange={setName} />
        <Choice name="country" value={countryCode} options={lists.countries} onChange={setCountry} />
        <Choice name="timezone" value={timezone} options={lists.timezones} onChange={setTimezone} />
        <Choice name="currency" value={currency} options={lists.currencies} onChange={setCurrency} />
      </fieldset>
      <Problem error={error} />
      <Submit busy={busy}>{t('completeSubmit')}</Submit>
    </form>
  );
}
