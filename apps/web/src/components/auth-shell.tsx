// Cadre des pages de compte : titre, choix de la langue, et les seuls textes dont les formulaires ont besoin.
// Avant la connexion, le panneau de présentation accompagne le formulaire ; la page du compte s'en passe.
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { LanguageSwitcher } from './language-switcher';
import { BrandLink, Showcase } from './showcase';

type Heading = 'login.title' | 'signup.title' | 'recovery.title' | 'invitation.title' | 'account.title';

export async function AuthShell({
  heading,
  intro,
  children,
}: {
  heading: Heading;
  /** Phrase d'accueil sous le titre. */
  intro?: 'loginIntro';
  children: ReactNode;
}) {
  const [t, showcase, { Auth }] = await Promise.all([
    getTranslations('Auth'),
    getTranslations('Showcase'),
    getMessages(),
  ]);
  const beforeSignIn = heading !== 'account.title';
  return (
    <NextIntlClientProvider messages={{ Auth }}>
      <div className={beforeSignIn ? 'auth-layout with-showcase' : 'auth-layout'}>
        {beforeSignIn && <Showcase />}
        <main className="auth-main">
          <header className="auth-top">
            <BrandLink />
            <LanguageSwitcher />
          </header>
          <div className="auth-body">
            <div className="auth-card">
              <h1>{t(heading)}</h1>
              {intro && <p className="auth-intro">{showcase(intro)}</p>}
              {children}
            </div>
          </div>
          {beforeSignIn && (
            <footer className="auth-foot">
              <p>{showcase('help')}</p>
            </footer>
          )}
        </main>
      </div>
    </NextIntlClientProvider>
  );
}
