// Cadre des pages de compte : titre, choix de la langue, et les seuls textes dont les formulaires ont besoin.
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { LanguageSwitcher } from './language-switcher';

type Heading = 'login.title' | 'signup.title' | 'recovery.title' | 'invitation.title' | 'account.title';

export async function AuthShell({ heading, children }: { heading: Heading; children: ReactNode }) {
  const [t, { Auth }] = await Promise.all([getTranslations('Auth'), getMessages()]);
  return (
    <NextIntlClientProvider messages={{ Auth }}>
      <main className="auth">
        <LanguageSwitcher />
        <h1>{t(heading)}</h1>
        {children}
      </main>
    </NextIntlClientProvider>
  );
}
