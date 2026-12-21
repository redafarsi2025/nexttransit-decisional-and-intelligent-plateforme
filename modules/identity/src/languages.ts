// Langue affichée chez un client (document maître, §31.3) : celle de la personne, sinon celle du client, sinon le français.
import { lockTenant, sql, type Locale, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied } from '@nexttransit/domain';
import { memberOf } from './administration.js';
import { authorize, type Actor } from './authorization.js';

export interface LanguageSettings {
  /** Langue par défaut du client, réglée par son administrateur. */
  defaultLocale: Locale;
  /** Langue choisie par la personne chez ce client ; `null` : elle suit celle du client. Toujours `null` pour le support. */
  personalLocale: Locale | null;
}

export async function readLanguageSettings(transaction: TenantTransaction, actor: Actor): Promise<LanguageSettings> {
  const { default_locale } = await transaction
    .selectFrom('iam.tenant')
    .select('default_locale')
    .executeTakeFirstOrThrow();
  if (actor.kind !== 'MEMBER') return { defaultLocale: default_locale, personalLocale: null };
  const membership = await transaction
    .selectFrom('iam.tenant_membership')
    .select('locale')
    .where('id', '=', actor.membershipId)
    .executeTakeFirstOrThrow();
  return { defaultLocale: default_locale, personalLocale: membership.locale };
}

/**
 * La personne choisit sa langue chez ce client, ou `null` pour suivre celle du client. Aucune permission :
 * c'est son affichage. Le support n'a pas d'appartenance, donc pas de langue à lui chez le client.
 */
export async function choosePersonalLocale(
  transaction: TenantTransaction,
  actor: Actor,
  locale: Locale | null,
): Promise<void> {
  const changed = await transaction
    .updateTable('iam.tenant_membership')
    .set({ locale, version: sql`version + 1` })
    .where('id', '=', memberOf(actor))
    .where('status', '=', 'ACTIVE')
    .returning('id')
    .executeTakeFirst();
  if (!changed) throw new AccessDenied();
}

/**
 * Seul un administrateur du client, avec le droit sur tout le client, change la langue par défaut.
 * Le support ne la change jamais à la place du client. Les langues personnelles ne bougent pas.
 * Le journal d'audit garde l'ancienne valeur, la nouvelle et l'auteur.
 */
export async function changeDefaultLocale(transaction: TenantTransaction, actor: Actor, locale: Locale): Promise<void> {
  memberOf(actor);
  await lockTenant(transaction);
  if (!(await authorize(transaction, actor).can('settings.manage', null))) throw new AccessDenied();
  await transaction
    .updateTable('iam.tenant')
    .set({ default_locale: locale, version: sql`version + 1` })
    .where('default_locale', '<>', locale)
    .execute();
}
