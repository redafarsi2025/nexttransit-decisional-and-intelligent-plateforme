// Les messages, en texte simple, dans les trois langues (apps/workers/messages).
import { readFileSync } from 'node:fs';
import { locales, type Locale, type MailJob } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';

type Kind = MailJob['kind'] | 'known_account';
type Catalog = Record<Kind, { subject: string; body: string }>;

const catalogs = Object.fromEntries(
  locales.map((locale) => [
    locale,
    JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')) as Catalog,
  ]),
) as Record<Locale, Catalog>;

const { signupTokenHours, recoveryTokenMinutes, invitationDays } = settings.accounts;
const periods = { hours: signupTokenHours, minutes: recoveryTokenMinutes, days: invitationDays };

/**
 * L'objet est un texte fixe : aucune valeur saisie n'entre dans un en-tête. Dans le corps, une valeur saisie
 * tient sur une ligne, pour ne pas se faire passer pour le reste du message.
 */
export function renderMessage(kind: Kind, locale: Locale, values: { link: string; tenant?: string }) {
  const { subject, body } = catalogs[locale][kind];
  const all: Record<string, string | number> = { ...periods, ...values };
  const text = body.replace(/\{(\w+)\}/g, (_place, name: string) => {
    const value = all[name];
    if (value === undefined) throw new Error(`Message ${kind} : valeur ${name} absente`);
    return String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
  });
  return { subject, text };
}
