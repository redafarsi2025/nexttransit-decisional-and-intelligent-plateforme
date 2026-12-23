'use client';
// Après la connexion : la langue de la personne chez l'entreprise active, et, pour son administrateur, celle de
// l'entreprise (§31.3). Changer de langue ne change que l'affichage.
import { locales, type Locale, type MeResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { useRouter } from '../i18n/navigation';
import { post } from '../lib/api';
import { card } from './card';
import { Problem, Submit, useSubmit } from './form';

type Active = NonNullable<MeResponse['active']>;

/** Le nom d'une langue écrit dans cette langue : « العربية » reste lisible quelle que soit la page. */
export const nativeName = (locale: Locale) => new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;

export function AccountLanguages({ active, onChange }: { active: Active; onChange: () => Promise<void> }) {
  const t = useTranslations('Auth.account.language');
  const router = useRouter();
  const { busy, error, run } = useSubmit();
  /** Après un enregistrement, la page passe dans la langue qui s'affiche désormais. */
  const show = (locale: Locale) => {
    router.replace('/account', { locale });
  };
  const choose = (choice: Locale | null) =>
    run(
      () => post('/me/locale', { locale: choice }),
      (answer) => {
        if (answer.ok) {
          // Même langue qu'affichée : l'adresse ne change pas, seul l'état relu met le bon bouton enfoncé.
          void onChange();
          show(choice ?? active.defaultLocale);
        }
        return undefined;
      },
    );
  const choices: { value: Locale | null; label: string }[] = [
    // Isolé (U+2068 … U+2069) : un nom latin garde ses parenthèses à leur place dans une phrase arabe.
    { value: null, label: t('followCompany', { language: `\u2068${nativeName(active.defaultLocale)}\u2069` }) },
    ...locales.map((locale) => ({ value: locale, label: nativeName(locale) })),
  ];
  return (
    <section {...card('organization')} aria-labelledby="language-title">
      <h2 id="language-title">{t('title')}</h2>
      <ul className="choices" aria-describedby="language-help">
        {choices.map(({ value, label }) => (
          <li key={value ?? 'company'}>
            <button
              type="button"
              className="secondary"
              lang={value ?? undefined}
              aria-pressed={active.personalLocale === value}
              disabled={busy}
              onClick={choose(value)}
            >
              <bdi>{label}</bdi>
            </button>
          </li>
        ))}
      </ul>
      <p className="hint" id="language-help">
        {t('help')}
      </p>
      <Problem error={error} />
      {active.permissions.includes('settings.manage') && (
        <CompanyLanguage
          active={active}
          onSaved={async (locale) => {
            await onChange();
            if (active.personalLocale === null) show(locale);
          }}
        />
      )}
    </section>
  );
}

function CompanyLanguage({ active, onSaved }: { active: Active; onSaved: (locale: Locale) => Promise<void> }) {
  const t = useTranslations('Auth.account.language.company');
  const id = useId();
  const [locale, setLocale] = useState<Locale>(active.defaultLocale);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useSubmit();
  return (
    <form
      onSubmit={run(
        () => post('/tenant/default-locale', { locale }),
        (answer) => {
          setSaved(answer.ok);
          if (answer.ok) void onSaved(locale);
          return undefined;
        },
      )}
    >
      <h3>{t('title')}</h3>
      <div className="field">
        <label htmlFor={id}>{t('label')}</label>
        <select
          id={id}
          value={locale}
          onChange={(event) => {
            setSaved(false);
            setLocale(event.target.value as Locale);
          }}
        >
          {locales.map((one) => (
            <option key={one} value={one} lang={one}>
              {nativeName(one)}
            </option>
          ))}
        </select>
        <p className="hint">{t('help')}</p>
      </div>
      <Problem error={error} />
      {saved && (
        <p role="status">{t('saved')}</p>
      )}
      <Submit busy={busy}>{t('submit')}</Submit>
    </form>
  );
}
