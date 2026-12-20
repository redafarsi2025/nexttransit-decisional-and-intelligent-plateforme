import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as rootParams from 'next/root-params';
import { routing } from './routing';

// Écrits en clair : le contrôle des frontières doit pouvoir suivre chaque import.
const messages = {
  fr: () => import('../../messages/fr.json'),
  ar: () => import('../../messages/ar.json'),
  en: () => import('../../messages/en.json'),
};

export default getRequestConfig(async ({ locale: requested }) => {
  const locale = requested ?? (await rootParams.locale());
  if (!hasLocale(routing.locales, locale)) notFound();
  return {
    locale,
    messages: (await messages[locale]()).default,
    // Une clé absente arrête le rendu au lieu d'afficher son nom à l'écran.
    onError: (error) => {
      throw error;
    },
  };
});
