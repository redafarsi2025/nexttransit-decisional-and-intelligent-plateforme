// Cadre des pages de compte : titre, choix de la langue, et les seuls textes dont les formulaires ont besoin.
import { getLocale, getMessages, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { IntlClient } from './intl-client';
import { LanguageSwitcher } from './language-switcher';

type Heading = 'login.title' | 'signup.title' | 'recovery.title' | 'invitation.title' | 'account.title';

/**
 * `signedIn` : la page suit la langue du compte, et son propre sélecteur l'enregistre. Sinon, le sélecteur
 * ne change que la page (§31.3 : avant la connexion, la langue du navigateur ne change rien d'office).
 */
export async function AuthShell({
  heading,
  signedIn = false,
  children,
}: {
  heading: Heading;
  signedIn?: boolean;
  children: ReactNode;
}) {
  const [t, fallback, locale, timeZone, { Auth }] = await Promise.all([
    getTranslations('Auth'),
    getTranslations('Fallback'),
    getLocale(),
    getTimeZone(),
    getMessages(),
  ]);
  return (
    <IntlClient locale={locale} timeZone={timeZone} messages={{ Auth }} fallback={fallback('missing')}>
      <main className="auth">
        {!signedIn && <LanguageSwitcher />}
        <h1>{t(heading)}</h1>
        {children}
      </main>
    </IntlClient>
  );
}
