import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as rootParams from 'next/root-params';
import type messagesFr from '../../messages/fr.json';
import { routing } from './routing';

export default getRequestConfig(async ({ locale: requested }) => {
  const locale = requested ?? (await rootParams.locale());
  if (!hasLocale(routing.locales, locale)) notFound();
  const messages = (await import(`../../messages/${locale}.json`)) as {
    default: typeof messagesFr;
  };
  return {
    locale,
    messages: messages.default,
    // Une clé absente arrête le rendu au lieu d'afficher son nom à l'écran.
    onError: (error) => {
      throw error;
    },
  };
});
