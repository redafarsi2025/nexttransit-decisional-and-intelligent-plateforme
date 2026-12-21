'use client';
// Textes des composants du navigateur. Une clé inconnue y affiche un texte générique, jamais la clé, et se journalise.
import { NextIntlClientProvider, type AbstractIntlMessages, type Locale } from 'next-intl';
import type { ReactNode } from 'react';

export function IntlClient({
  locale,
  timeZone,
  messages,
  fallback,
  children,
}: {
  locale: Locale;
  timeZone: string;
  messages: AbstractIntlMessages | null;
  /** Le texte générique, déjà traduit par le serveur. */
  fallback: string;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      timeZone={timeZone}
      messages={messages}
      getMessageFallback={() => fallback}
      onError={(error) => {
        console.error(JSON.stringify({ event: 'translation_error', locale, code: error.code }));
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}
