// Cadre des pages du produit, une fois connecté : marque, navigation et page. Les textes viennent des catalogues.
import { getLocale, getMessages, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { IntlClient } from './intl-client';
import { AppNav, type Section } from './fleet/app-nav';
import { BrandLink } from './showcase';

export async function AppShell({ section, children }: { section: Section; children: ReactNode }) {
  const [fallback, locale, timeZone, messages] = await Promise.all([
    getTranslations('Fallback'),
    getLocale(),
    getTimeZone(),
    getMessages(),
  ]);
  // Le navigateur ne reçoit que les textes des écrans du parc, des dépenses, de la maintenance, de la disponibilité, des jours d'arrêt, des décisions et les messages d'erreur communs.
  const { Fleet, Assets, Expenses, Import, Maintenance, Availability, Downtime, Decision } = messages;
  const { errors } = messages.Auth;
  return (
    <IntlClient
      locale={locale}
      timeZone={timeZone}
      messages={{ Fleet, Assets, Expenses, Import, Maintenance, Availability, Downtime, Decision, Auth: { errors } }}
      fallback={fallback('missing')}
    >
      <div className="app-layout">
        <header className="app-top">
          <BrandLink />
          <AppNav current={section} />
        </header>
        <main className="app-main">{children}</main>
      </div>
    </IntlClient>
  );
}
