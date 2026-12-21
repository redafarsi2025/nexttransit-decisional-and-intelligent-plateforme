import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as rootParams from 'next/root-params';
import french from '../../messages/fr.json';
import { completeWithFrench, missingTranslationLog } from './catalog';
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
  const loaded = (await messages[locale]()).default;
  return {
    locale,
    // Aucun écran n'affiche encore de date. Celui qui en affichera passera le fuseau du client (règle des données).
    timeZone: 'UTC',
    // Le contrôle des clés refuse déjà une version incomplète : ce repli ne sert qu'à un cas qui lui échappe.
    messages: completeWithFrench(loaded, french, (key) => {
      console.error(missingTranslationLog(locale, key));
    }),
    onError: (error) => {
      console.error(JSON.stringify({ event: 'translation_error', locale, code: error.code }));
    },
    // Une clé inconnue même du français : un texte générique, jamais la clé.
    getMessageFallback: () => french.Fallback.missing,
  };
});
