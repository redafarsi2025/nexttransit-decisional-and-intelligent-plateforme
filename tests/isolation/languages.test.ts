// Langues (document maître, §31.3, essai S-26) : français pour tout nouveau client, langue par défaut réglée
// par l'administrateur seul, langue personnelle gardée et propre à chaque client, e-mails dans la langue du destinataire.
import { readFileSync } from 'node:fs';
import { errorResponse, meResponse, type Locale } from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type TenantId } from '@nexttransit/domain';
import { changeDefaultLocale, choosePersonalLocale, readLanguageSettings } from '@nexttransit/identity';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { root } from '../../tools/database.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';
import { codeFor, newEmail, newSecret, startProduct, tokenIn, type Product } from './product.ts';

let product: Product;
beforeAll(async () => {
  product = await startProduct();
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
});

const me = async (cookie: string) => meResponse.parse((await product.send('GET', '/me', { cookie })).json());
const languages = async (cookie: string) => {
  const { locale, active } = await me(cookie);
  return { locale, active: active?.locale, defaultLocale: active?.defaultLocale, personal: active?.personalLocale };
};
const errorOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) =>
  `${String(status)} ${errorResponse.parse(json()).error}`;
const setDefault = (cookie: string, locale: unknown) =>
  product.send('POST', '/tenant/default-locale', { cookie, body: { locale } });
const setPersonal = (cookie: string, locale: unknown) => product.send('POST', '/me/locale', { cookie, body: { locale } });

/** Sujets des e-mails, tels que le worker les écrit dans chaque langue. */
const subjects = Object.fromEntries(
  (['fr', 'ar', 'en'] as const).map((locale) => [
    locale,
    JSON.parse(readFileSync(`${root}/apps/workers/messages/${locale}.json`, 'utf8')) as Record<string, { subject: string }>,
  ]),
) as Record<Locale, Record<string, { subject: string }>>;

describe('langue du client et langue de la personne', () => {
  it("un nouveau client s'ouvre en français ; son administrateur passe en arabe ; un autre rôle ne le peut pas", async () => {
    const admin = await product.signUp();
    const auditor = await product.colleague(admin, 'AUDITOR');
    expect(await languages(admin.cookie)).toEqual({ locale: 'fr', active: 'fr', defaultLocale: 'fr', personal: null });

    expect(errorOf(await setDefault(auditor.cookie, 'ar'))).toBe('403 access_denied');
    expect((await languages(admin.cookie)).defaultLocale).toBe('fr');

    expect((await setDefault(admin.cookie, 'ar')).status).toBe(204);
    // Les deux suivent la langue du client : aucune n'a de langue personnelle.
    for (const person of [admin, auditor]) {
      expect(await languages(person.cookie)).toEqual({ locale: 'ar', active: 'ar', defaultLocale: 'ar', personal: null });
    }
  });

  it('une langue personnelle est conservée quand la langue du client change, et se retire', async () => {
    const admin = await product.signUp();
    const technician = await product.colleague(admin, 'TECHNICIAN');
    // Aucune permission n'est demandée : c'est l'affichage de la personne.
    expect((await setPersonal(technician.cookie, 'en')).status).toBe(204);
    expect(await languages(technician.cookie)).toMatchObject({ locale: 'en', personal: 'en', defaultLocale: 'fr' });

    expect((await setDefault(admin.cookie, 'ar')).status).toBe(204);
    expect(await languages(technician.cookie)).toMatchObject({ locale: 'en', personal: 'en', defaultLocale: 'ar' });
    expect((await languages(admin.cookie)).locale).toBe('ar');

    // La langue suit la session relue en base : une nouvelle connexion la retrouve.
    const again = await product.logIn(technician.email, technician.password);
    expect((await languages(again)).locale).toBe('en');

    expect((await setPersonal(technician.cookie, null)).status).toBe(204);
    expect(await languages(technician.cookie)).toMatchObject({ locale: 'ar', personal: null });
  });

  it('une personne de deux clients a une langue dans chacun ; un client ne change rien chez l’autre', async () => {
    const first = await product.signUp();
    const second = await product.signUp();
    const person = await product.colleague(first, 'AUDITOR');
    // Invitée aussi par le second client, elle accepte avec sa session.
    await product.send('POST', '/invitations', {
      cookie: second.cookie,
      body: { email: person.email, role: 'AUDITOR', nodeId: null },
    });
    const token = tokenIn((await product.mailbox.take(person.email)).text);
    expect((await product.send('POST', '/invitations/accept', { cookie: person.cookie, body: { token } })).status).toBe(
      204,
    );
    const tenants = (await me(person.cookie)).tenants.map(({ tenantId }) => tenantId);
    const [firstId, secondId] = [(await me(first.cookie)).active?.tenantId, (await me(second.cookie)).active?.tenantId];
    expect(tenants.sort()).toEqual([firstId, secondId].sort());
    const enter = async (tenantId: string | undefined) => {
      expect((await product.send('POST', '/me/tenant', { cookie: person.cookie, body: { tenantId } })).status).toBe(204);
    };

    await enter(firstId);
    expect((await setPersonal(person.cookie, 'en')).status).toBe(204);
    expect((await setDefault(second.cookie, 'ar')).status).toBe(204);
    expect((await languages(first.cookie)).defaultLocale).toBe('fr');
    expect((await languages(person.cookie)).locale).toBe('en');

    await enter(secondId);
    expect(await languages(person.cookie)).toMatchObject({ locale: 'ar', personal: null, defaultLocale: 'ar' });
    await enter(firstId);
    expect((await languages(person.cookie)).locale).toBe('en');
  });

  it('une langue inconnue, absente ou en trop est refusée', async () => {
    const admin = await product.signUp();
    for (const body of [{ locale: 'de' }, {}, { locale: 'fr', tenantId: admin.email }, { locale: 'AR' }]) {
      const sent = { cookie: admin.cookie, body };
      expect(errorOf(await product.send('POST', '/me/locale', sent)), JSON.stringify(body)).toBe('400 invalid_request');
      expect(errorOf(await product.send('POST', '/tenant/default-locale', sent))).toBe('400 invalid_request');
    }
    // `null` n'a pas de sens pour le client : il a toujours une langue.
    expect(errorOf(await setDefault(admin.cookie, null))).toBe('400 invalid_request');
    for (const url of ['/me/locale', '/tenant/default-locale']) {
      expect(errorOf(await product.send('POST', url, { body: { locale: 'ar' } }))).toBe('401 unauthenticated');
    }
  });

  it('les e-mails partent dans la langue du destinataire', async () => {
    const admin = await product.signUp();
    expect((await setDefault(admin.cookie, 'ar')).status).toBe(204);
    // Une invitation s'ouvre dans la langue du client.
    const email = newEmail();
    await product.send('POST', '/invitations', { cookie: admin.cookie, body: { email, role: 'AUDITOR', nodeId: null } });
    const invitation = await product.mailbox.take(email);
    expect(invitation.subject).toBe(subjects.ar['invitation']?.subject);
    expect(invitation.text).toContain('/ar/invitation#');

    const password = newSecret();
    const body = { token: tokenIn(invitation.text), account: { displayName: 'Collègue', password } };
    expect((await product.send('POST', '/invitations/accept', { body })).status).toBe(204);
    const cookie = await product.logIn(email, password);
    expect((await setPersonal(cookie, 'en')).status).toBe(204);
    const setup = await product.send('POST', '/me/second-factor/setup', { cookie });
    const { secret } = setup.json() as { secret: string };
    await product.send('POST', '/me/second-factor/confirm', { cookie, body: { password, code: codeFor(secret) } });
    expect((await product.mailbox.take(email)).subject).toBe(subjects.en['second_factor_enabled']?.subject);
  });
});

describe('règles du module, sous la sécurité au niveau des lignes', () => {
  let api: Database;
  let owner: pg.Client;
  let make: ReturnType<typeof fixture>;
  beforeAll(async () => {
    owner = await product.database.connect('nt_owner');
    make = fixture(owner);
    api = openDatabase(product.database.urlOf('nt_app'), {
      maxConnections: 2,
      onError: (error) => {
        throw error;
      },
    });
  });
  afterAll(async () => {
    await (api as Database | undefined)?.close();
  });

  it("le support ne change pas la langue d'un client à sa place, et n'a pas de langue personnelle chez lui", async () => {
    const tenant = await make.tenant();
    const admin = await make.member(tenant);
    await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
    const support = { kind: 'SUPPORT', userId: await make.user() } as const;
    await make.support(tenant, admin.id, null, { userId: support.userId });
    const inside = <T>(work: (transaction: TenantTransaction) => Promise<T>) => withTenant(api, tenant, work, support);

    await expect(inside((transaction) => changeDefaultLocale(transaction, support, 'ar'))).rejects.toThrow(AccessDenied);
    await expect(inside((transaction) => choosePersonalLocale(transaction, support, 'ar'))).rejects.toThrow(AccessDenied);
    expect(await inside((transaction) => readLanguageSettings(transaction, support))).toEqual({
      defaultLocale: 'fr',
      personalLocale: null,
    });
  });

  it("un administrateur limité à un nœud ne change pas la langue de tout le client", async () => {
    const tenant = await make.tenant();
    const region = await make.node(tenant, 'LEGAL_ENTITY');
    const local = await make.member(tenant);
    await make.role(tenant, local.id, 'TENANT_ADMIN', region.id);
    const attempt = withTenant(api, tenant, (transaction) => changeDefaultLocale(transaction, local.actor, 'ar'), local.actor);
    await expect(attempt).rejects.toThrow(AccessDenied);
    expect(
      (await withTenant(api, tenant, (transaction) => readLanguageSettings(transaction, local.actor), local.actor))
        .defaultLocale,
    ).toBe('fr');
  });

  it("le changement de la langue du client est au journal d'audit, avec son auteur ; un membre suspendu ne choisit rien", async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const admin = await make.member(tenant);
    await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
    const suspended = await make.member(tenant, { status: 'SUSPENDED' });

    await withTenant(api, tenant, (transaction) => changeDefaultLocale(transaction, admin.actor, 'en'), admin.actor);
    // La même valeur une seconde fois : rien ne change, rien n'est ajouté au journal.
    await withTenant(api, tenant, (transaction) => changeDefaultLocale(transaction, admin.actor, 'en'), admin.actor);
    await expect(
      withTenant(api, tenant, (transaction) => choosePersonalLocale(transaction, suspended.actor, 'ar'), suspended.actor),
    ).rejects.toThrow(AccessDenied);

    const read = async (id: TenantId, query: string) => (await inTenant(owner, id, () => owner.query<Record<string, unknown>>(query))).rows;
    expect(
      await read(
        tenant,
        `SELECT actor_kind, actor_id, before->>'default_locale' AS before, after->>'default_locale' AS after
         FROM ops.audit_log WHERE object_type = 'iam.tenant' AND action = 'UPDATE'`,
      ),
    ).toEqual([{ actor_kind: 'MEMBER', actor_id: admin.id, before: 'fr', after: 'en' }]);
    // L'autre client n'a pas bougé.
    expect(await read(other, 'SELECT default_locale FROM iam.tenant')).toEqual([{ default_locale: 'fr' }]);
  });
});
