'use client';
// Choix de la langue avant la connexion. Le jeton d'un lien reçu (après « # ») suit le changement de langue.
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { usePathname } from '../i18n/navigation';
import { routing } from '../i18n/routing';

export function LanguageSwitcher() {
  const t = useTranslations('Auth');
  const current = useLocale();
  const pathname = usePathname();
  const [hash, setHash] = useState('');
  useEffect(() => {
    const read = () => {
      setHash(window.location.hash);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => {
      window.removeEventListener('hashchange', read);
    };
  }, []);
  return (
    <nav aria-label={t('languages')} className="languages">
      <ul>
        {routing.locales.map((locale) => (
          <li key={locale}>
            <a
              href={`/${locale}${pathname === '/' ? '' : pathname}${hash}`}
              lang={locale}
              hrefLang={locale}
              aria-current={locale === current ? 'true' : undefined}
            >
              {new Intl.DisplayNames([locale], { type: 'language' }).of(locale)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
