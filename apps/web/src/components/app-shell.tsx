// Cadre des pages du produit, une fois connecté : marque, navigation et page. Les textes viennent des catalogues.
import { getLocale, getMessages, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { IntlClient } from './intl-client';
import { AppNav, type Section } from './fleet/app-nav';
import { FieldSender } from './fleet/field-state';
import { BrandLink } from './showcase';

export async function AppShell({ section, children }: { section: Section; children: ReactNode }) {
  const [fallback, locale, timeZone, messages] = await Promise.all([
    getTranslations('Fallback'),
    getLocale(),
    getTimeZone(),
    getMessages(),
  ]);
  // Le navigateur ne reçoit que les textes des écrans du produit et les messages d'erreur communs.
  const { Overview, Fleet, Signals, Assets, Documents, Custody, Expenses, Fuel, Contracts, Import, Maintenance, Services, Inspections, Availability, Downtime, Indicators, Decision, Alerts, Attachments, Field, Map, Positions, Views } = messages;
  const { errors } = messages.Auth;
  return (
    <IntlClient
      locale={locale}
      timeZone={timeZone}
      messages={{ Overview, Fleet, Signals, Assets, Documents, Custody, Expenses, Fuel, Contracts, Import, Maintenance, Services, Inspections, Availability, Downtime, Indicators, Decision, Alerts, Attachments, Field, Map, Positions, Views, Auth: { errors } }}
      fallback={fallback('missing')}
    >
      <div className="app-layout">
        <header className="app-top">
          <BrandLink href="/home" />
          <AppNav current={section} />
        </header>
        <main className="app-main">
          {/* La page de saisie envoie elle-même, et le dit mieux. */}
          {section !== 'field' && <FieldSender />}
          {children}
        </main>
      </div>
    </IntlClient>
  );
}
