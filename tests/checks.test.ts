// Chaque contrôle de « pnpm verify » doit refuser la faute qu'il surveille.
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { boundaryFaults } from '../tools/checks/boundaries.ts';
import { dependencyFaults, type DependencyInputs } from '../tools/checks/dependencies.ts';
import { disabledTestFaults, isTestFile, unreportedTestFaults } from '../tools/checks/disabled-tests.ts';
import { repositoryFiles } from '../tools/checks/files.ts';
import { hardcodedTextFaults, repositoryHardcodedTextFaults } from '../tools/checks/hardcoded-text.ts';
import { hardcodedValueFaults, hardcodedValues } from '../tools/checks/hardcoded-values.ts';
import { migrationFaults, strayMigrationFaults } from '../tools/checks/migrations.ts';
import { ownershipFaults, readOwnershipInputs } from '../tools/checks/ownership.ts';
import { secretFaults } from '../tools/checks/secrets.ts';
import { icuParameters, locales, translationFaults } from '../tools/checks/translations.ts';
import { composeFile, foreignProjectFaults } from '../tools/compose.ts';
import { root } from '../tools/database.ts';

describe('types', () => {
  const configs = ['tsconfig.json', ...globSync('{apps,packages,modules}/*/tsconfig.json', { cwd: root })];

  it.each(configs)('%s garde le mode strict', (file) => {
    const path = join(root, file);
    const { options } = ts.parseJsonConfigFileContent(
      ts.readConfigFile(path, (name) => ts.sys.readFile(name)).config,
      ts.sys,
      join(path, '..'),
    );
    expect(options).toMatchObject({
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: true,
    });
    for (const [name, value] of Object.entries(options)) {
      if (/^strict|^noImplicit|^useUnknown/.test(name)) expect(value, name).toBe(true);
    }
  });
});

describe('style de code', () => {
  const eslint = new ESLint({ cwd: root });
  const rulesBrokenBy = async (code: string, file: string) => {
    const [result] = await eslint.lintText(code, { filePath: join(root, file) });
    return result?.messages.map((message) => message.ruleId);
  };

  it.each([
    ['any', 'export const value: any = 1;', 'apps/api/src/main.ts', '@typescript-eslint/no-explicit-any'],
    [
      'une promesse oubliée',
      'const save = () => Promise.resolve();\nsave();\nexport {};',
      'apps/api/src/main.ts',
      '@typescript-eslint/no-floating-promises',
    ],
    [
      'un texte en dur',
      'export default function Page() { return <p>Bonjour</p>; }',
      'apps/web/src/app/[locale]/page.tsx',
      'no-restricted-syntax',
    ],
    ['createRequire', "import { createRequire } from 'node:module';\nexport const load = createRequire(import.meta.url);", 'packages/domain/src/index.ts', 'no-restricted-syntax'],
    ['node:module par un autre chemin', "export const load = process.getBuiltinModule('node:module');", 'apps/api/src/main.ts', 'no-restricted-syntax'],
    ["un import() d'une valeur calculée", "const name = ['p', 'g'].join('');\nexport const load = () => import(name);", 'apps/workers/src/main.ts', 'no-restricted-syntax'],
    ['un contexte de client posé hors de packages/database', "export const query = \"SELECT set_config('app.tenant_id', $1, true)\";", 'modules/identity/src/index.ts', 'no-restricted-syntax'],
    ['un contexte de client dans un modèle de texte', 'export const query = (id: string) => `SET LOCAL app.tenant_id = ${id}`;', 'apps/workers/src/main.ts', 'no-restricted-syntax'],
    ['un contexte de client écrit en majuscules', "export const query = \"SELECT set_config('APP.Tenant_Id', $1, true)\";", 'modules/identity/src/index.ts', 'no-restricted-syntax'],
    ['un contexte de client écrit en morceaux', "export const query = \"SELECT set_config('app.' || 'tenant_id', $1, true)\";", 'modules/identity/src/index.ts', 'no-restricted-syntax'],
    ['un réglage dont le nom est reçu', 'export const query = (name: string) => `SELECT set_config(${name}, $1, true)`;', 'apps/workers/src/main.ts', 'no-restricted-syntax'],
    ['un contexte de client entre guillemets', 'export const query = `SET LOCAL app."tenant_id" = $1`;', 'apps/workers/src/main.ts', 'no-restricted-syntax'],
    ["un require() d'une valeur calculée", "const name = ['p', 'g'].join('');\nmodule.exports = require(name);", 'apps/workers/src/charge.cjs', 'no-restricted-syntax'],
    ['module.require', "module.exports = module.require('pg');", 'apps/workers/src/charge.cjs', 'no-restricted-syntax'],
    ["un import() d'une valeur calculée dans le site", "const name = ['p', 'g'].join('');\nexport const load = () => import(name);", 'apps/web/src/app/[locale]/page.tsx', 'no-restricted-syntax'],
  ])('refuse %s', async (_case, code, file, rule) => {
    expect(await rulesBrokenBy(code, file)).toContain(rule);
  });

  const page = (jsx: string) => `export default function Page({ t, on }: { t: (key: string) => string; on: boolean }) { return ${jsx}; }`;
  const webPage = 'apps/web/src/app/[locale]/page.tsx';
  it.each([
    ["<input placeholder='Nom' />"],
    ["<p title='Parc'>{t('a')}</p>"],
    ["<img alt='Logo' />"],
    ["<nav aria-label='Langues' />"],
    ["<nav aria-label={'Langues'} />"],
    ['<nav aria-label={`Langues`} />'],
    ["<p title={on ? 'Oui' : t('a')} />"],
    ["<p>{'Texte'}</p>"],
    ["<>{'Texte'}</>"],
    ['<p>{`Texte ${t("a")}`}</p>'],
    ["<p>{on && 'Texte'}</p>"],
  ])('refuse le texte en dur : %s', async (jsx) => {
    expect(await rulesBrokenBy(page(jsx), webPage)).toContain('no-restricted-syntax');
  });

  it('accepte les textes traduits, les valeurs techniques et un import() écrit en clair', async () => {
    const code = page(
      `<form id="parc"><img alt="" /><input type="text" placeholder={t('a')} aria-label={on ? t('a') : t('b')} />{t('a')}{' · '}</form>`,
    );
    expect(await rulesBrokenBy(code, webPage)).not.toContain('no-restricted-syntax');
    const lazy = "export const load = () => import('./app.js');";
    expect(await rulesBrokenBy(lazy, 'apps/api/src/main.ts')).toEqual([]);
  });

  it('refuse un commentaire qui désactive une règle : il reste sans effet et se signale', async () => {
    const code = '/* eslint-disable */\n// eslint-disable-next-line\nexport const value: any = 1;';
    const broken = await rulesBrokenBy(code, 'apps/api/src/main.ts');
    expect(broken).toContain('@typescript-eslint/no-explicit-any');
    expect(broken?.filter((rule) => rule === null)).toHaveLength(2);
  });
});

describe('essais désactivés', () => {
  const report = (...statuses: string[]) => ({
    numTotalTests: statuses.length,
    testResults: [
      { name: 'a.test.ts', assertionResults: statuses.map((status) => ({ fullName: status, status })) },
    ],
  });

  it('refuse skip, only et todo, et une exécution vide', () => {
    expect(disabledTestFaults(report('passed'))).toEqual([]);
    expect(disabledTestFaults(report('passed', 'skipped'))).toHaveLength(1);
    expect(disabledTestFaults(report('pending', 'todo', 'disabled'))).toHaveLength(3);
    expect(disabledTestFaults(report())).toHaveLength(1);
  });

  it.each([
    ['modules/assets/src/asset.spec.ts', ''],
    ['apps/web/src/app/page.test.tsx', ''],
    ['tools/verify.test.mjs', ''],
    ['packages/domain/src/__tests__/unit.ts', ''],
    ['tests/oubli.ts', "import { expect, it } from 'vitest';"],
  ])('reconnaît %s comme un fichier de test', (file, content) => {
    expect(isTestFile(file, content)).toBe(true);
  });

  it('ignore docs/, les fichiers sans essai et les outils des essais', () => {
    expect(isTestFile('docs/gate-0/essai-pile/rls.test.ts', '')).toBe(false);
    expect(isTestFile('packages/domain/src/index.ts', 'export const it = 1;')).toBe(false);
    expect(isTestFile('tests/isolation/aide.ts', "import { expect } from 'vitest';")).toBe(false);
  });

  it('refuse un fichier de test absent des rapports', () => {
    const files = ['apps/web/a.spec.tsx', 'packages/domain/b.test.ts'];
    const reported = [join(root, 'packages/domain/b.test.ts')];
    expect(unreportedTestFaults(root, files, reported)).toEqual([
      "apps/web/a.spec.tsx : fichier de test qu'aucun projet Vitest ne lance",
    ]);
  });
});

describe('frontières', () => {
  it('refuse chaque import interdit, et seulement ceux-là', async () => {
    const faults = await boundaryFaults(join(root, 'tests/fixtures/boundaries'));
    const summary = [...new Set(faults.map((f) => f.replace(/ → .* : /, ' : ')))].sort();
    expect(summary).toEqual([
      'apps/api/src/internal.ts : entree-de-module',
      'apps/api/src/missing.ts : import-introuvable',
      'apps/web/src/application.ts : entre-applications',
      'apps/web/src/application.ts : site-sans-base',
      'apps/web/src/database.ts : base-par-son-paquet',
      'apps/web/src/database.ts : site-sans-base',
      'apps/web/src/indirect.ts : site-sans-base',
      'apps/web/src/module.ts : site-sans-base',
      'modules/maintenance/src/application.ts : module-sans-application',
      'modules/maintenance/src/database.ts : base-par-son-paquet',
      'modules/maintenance/src/database.ts : import-introuvable',
      'modules/maintenance/src/index.ts : module-interne',
      'packages/domain/src/index.ts : base-par-son-paquet',
      'packages/domain/src/index.ts : domaine-seul',
      'packages/shared/src/application.ts : paquet-commun',
      'packages/shared/src/index.ts : base-par-son-paquet',
      'packages/shared/src/module.ts : paquet-commun',
    ]);
    expect(faults.filter((fault) => fault.endsWith('domaine-seul'))).toHaveLength(2);
    const ofMaintenance = faults.filter((fault) => /^modules.+base-par-son-paquet$/.test(fault));
    expect(ofMaintenance).toHaveLength(2); // pg et kysely
  });
});

describe('propriété des tables (S-01)', () => {
  const owners = {
    schemas: { iam: 'identity', org: 'organization', events: 'socle', public: 'socle' },
    tables: { 'org.special': 'identity' },
    reads: { 'org.node': { identity: 'lit l’arbre' }, 'org.other': { identity: ' ' } },
  };
  const objects = ['iam.member', 'org.node', 'org.special', 'org.other', 'events.outbox', 'public.schema_migrations'];
  const source = (file: string, text: string) => ({ file, text });

  it('refuse une table sans propriétaire, et un module qui nomme la table d’un autre', () => {
    const faults = ownershipFaults({
      owners,
      objects: [...objects, 'assets.asset'],
      sources: [
        source('modules/identity/src/a.ts', "selectFrom('iam.member'); selectFrom('org.special'); FROM org.node"),
        source('modules/organization/src/b.ts', "insertInto('org.node'); selectFrom('iam.member')"),
        source('modules/organization/src/c.ts', "insertInto('events.outbox')"),
        source('modules/identity/src/d.ts', 'FROM org.other'),
        source('modules/identity/src/f.ts', "deleteFrom('org.node')"),
        source('modules/identity/src/g.ts', 'UPDATE org.node SET x = 1'),
        source('apps/api/src/h.ts', "sql`select set_config('app.actor_id', ${id}, true)`"),
        source('packages/database/src/e.ts', "insertInto('events.outbox')"),
      ],
    });
    expect(faults.sort()).toEqual([
      'apps/api/src/h.ts : le contexte de transaction se pose seulement par withTenant',
      'assets.asset : aucun propriétaire',
      'modules/identity/src/d.ts : org.other appartient à organization, pas à identity',
      'modules/identity/src/f.ts : org.node est permise en lecture seulement à identity',
      'modules/identity/src/g.ts : org.node est permise en lecture seulement à identity',
      'modules/organization/src/b.ts : iam.member appartient à identity, pas à organization',
      'modules/organization/src/c.ts : events.outbox appartient à socle, pas à organization',
      'org.other : lecture par identity sans raison',
    ]);
  });

  it('le dépôt respecte ses propriétaires', () => {
    expect(ownershipFaults(readOwnershipInputs(root))).toEqual([]);
  });
});

describe('traductions', () => {
  const same = { title: 'Parc', count: '{n, plural, one {# actif} other {# actifs}}' };

  it('accepte trois langues complètes, avec des pluriels différents', () => {
    const ar = { title: 'الحظيرة', count: '{n, plural, zero {لا شيء} one {أصل} two {أصلان} other {# أصول}}' };
    expect(translationFaults({ fr: same, ar, en: same })).toEqual([]);
  });

  it.each([
    ['une clé absente', { count: same.count }, 'title : absente en ar'],
    ['une clé vide', { ...same, title: ' ' }, 'title : vide en ar'],
    ['un paramètre renommé', { ...same, title: '{nom}' }, 'title : paramètres différents'],
    ['un type de paramètre changé', { ...same, count: '{n}' }, 'count : paramètres différents'],
    ['un message illisible', { ...same, title: 'Parc {' }, 'title : message illisible en ar'],
    ['un pluriel sans « other »', { ...same, count: '{n, plural, one {# actif}}' }, 'count : message illisible en ar (n : branche « other » absente)'],
    ['une balise ajoutée', { ...same, title: '<b>Parc</b>' }, 'title : paramètres différents'],
    ['une balise non fermée', { ...same, title: '<b>Parc' }, 'title : message illisible en ar (balise <b> non fermée)'],
    ['des balises croisées', { ...same, title: '<b><i>Parc</b></i>' }, 'title : message illisible en ar'],
    ['une balise ouverte dans une branche et fermée après', { ...same, count: '{n, plural, other {<b>#}}</b>' }, 'count : message illisible en ar'],
  ])('refuse %s', (_case, ar, fault) => {
    const faults = translationFaults({ fr: same, ar, en: same });
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it("refuse un point dans le nom d'une clé, que next-intl ne trouverait jamais", () => {
    const dotted = { ...same, missing: { 'reading.KM': 'Relevé' } };
    expect(translationFaults({ fr: dotted, ar: dotted, en: dotted })).toEqual(
      locales.map((locale) => `missing.reading.KM : point dans le nom d'une clé en ${locale}`),
    );
  });

  it('refuse des branches select différentes, et un select sans « other »', () => {
    const state = (branches: string) => ({ state: `{s, select, ${branches}}` });
    const full = state('open {Ouvert} closed {Fermé} other {Inconnu}');
    const faults = (ar: Record<string, string>) => translationFaults({ fr: full, ar, en: full });
    expect(faults(state('closed {مغلق} open {مفتوح} other {غير معروف}'))).toEqual([]);
    expect(faults(state('open {مفتوح} other {غير معروف}'))[0]).toContain('state : paramètres différents');
    expect(faults(state('open {مفتوح} closed {مغلق}'))[0]).toContain('branche « other » absente');
  });

  it('accepte les mêmes balises dans un autre ordre', () => {
    const fr = { title: '<b>Parc</b> et <lien>coûts</lien><br/>' };
    const ar = { title: '<lien>التكاليف</lien><br/> <b>الحظيرة</b>' };
    expect(translationFaults({ fr, ar, en: fr })).toEqual([]);
  });

  it('lit les paramètres imbriqués et ignore le texte entre apostrophes', () => {
    expect(icuParameters("{n, plural, other {{nom} a # actifs}} le {d, date, short} '{texte}' l''eau")).toEqual(
      ['d:date', 'n:plural', 'nom'],
    );
  });
});

describe('textes écrits en dur (§31.3)', () => {
  const faults = (source: string) => hardcodedTextFaults('apps/web/src/components/essai.tsx', source);

  it.each([
    ['un texte entre deux balises', '<p>Bonjour</p>'],
    ['un texte arabe', '<p>مرحبا</p>'],
    ['une chaîne entre accolades', "<p>{'Envoyer'}</p>"],
    ['un gabarit sans variable', '<p>{`Envoyer`}</p>'],
    ['un libellé pour lecteur d’écran', '<nav aria-label="Langues" />'],
    ['un titre entre accolades', "<abbr title={'Kilomètres'} />"],
    ['une indication de saisie', '<input placeholder="Votre nom" />'],
    ['une condition', "<p>{ok ? t('oui') : 'Non'}</p>"],
    ['un « et » logique', "<p>{ok && 'Enregistré'}</p>"],
    ['une valeur de repli', "<p>{nom ?? 'Inconnu'}</p>"],
    ['un gabarit avec variable', '<p>{`Bonjour ${nom}`}</p>'],
    ['une chaîne entre parenthèses, avec as', "<p>{('Texte' as string)}</p>"],
    ['un libellé conditionnel', "<nav aria-label={ok ? t('a') : 'Langues'} />"],
  ])('refuse %s', (_case, element) => {
    expect(faults(`export const X = () => ${element};`)).toHaveLength(1);
  });

  it('accepte les textes traduits, la ponctuation, les codes et les attributs techniques', () => {
    const source = `export const X = ({ t, code, ok, n, list }) => (
      <div className="stack" dir="ltr" lang="ar">
        <h1>{t('title')}</h1>
        <p>{code} · ({t('hint')}) : 12 {ok ? t('oui') : t('non')} {code + ' · ' + n} {list.join(', ')}</p>
        <input type="email" autoComplete="email" aria-label={t('email')} />
      </div>
    );`;
    expect(faults(source)).toEqual([]);
  });

  it('le dépôt n’en contient aucun', () => {
    expect(repositoryHardcodedTextFaults(root, repositoryFiles(root))).toEqual([]);
  });
});

describe('valeurs en dur', () => {
  const found = (source: string) => hardcodedValues('modules/essai/src/essai.ts', source).map(({ kind }) => kind);

  it.each([
    ['une adresse', "const api = 'http://api.essai.invalid';", 'adresse'],
    ['une adresse dans un gabarit', 'const api = `https://essai.invalid/${path}`;', 'adresse'],
    ['une adresse IP', "listen('10.0.0.1');", 'adresse'],
    ['une boîte', "const from = 'alertes@essai.invalid';", 'adresse e-mail'],
    ['une devise', "const currency = 'DZD';", 'devise'],
    ['un fuseau', "const zone = 'Africa/Algiers';", 'fuseau horaire'],
    ['une durée dans une requête', "sql`now() - interval '30 days'`;", 'durée'],
    ['un délai nommé', 'const retryDelay = 5 * 60;', 'réglage'],
    ['un montant dans un objet', 'const rule = { dailyCost: 15_000 };', 'réglage'],
    ['un maximum par défaut', 'function cut(text: string, max = 500) { return text.slice(0, max); }', 'réglage'],
    ['un seuil comparé', 'if (alert.days >= 30) raise();', 'seuil'],
    ['un seuil à gauche', 'if (5 < openCount) raise();', 'seuil'],
    ['une longueur comparée', 'if (name.length > 120) refuse();', 'seuil'],
    ['une unité supposée', "const unit = meter ?? 'KM';", 'valeur supposée'],
    ['un nombre supposé', 'const days = policy.days ?? 30;', 'valeur supposée'],
    ['un réglage du serveur supposé', "const host = process.env['API_HOST'] ?? 'api';", 'valeur supposée'],
    ['une borne de contrat', 'const name = z.string().max(200);', 'borne'],
    ['une longueur passée à un contrôle', 'const title = textLine(details.title, 200);', 'borne'],
    ['un nombre de lignes', 'sql`SELECT id FROM decision.outcome LIMIT 10`;', 'borne'],
    ['une taille de réserve de connexions', "openDatabase(url, { maxConnections: 10 });", 'réglage'],
    ['une limite de tentatives', 'const login = { pair: 10 };', 'réglage'],
    ['la durée d’un lien', 'const lasts = { recoveryToken: 30 * 60 };', 'réglage'],
    ['un week-end', 'const policy = { restDays: [5, 6] };', 'réglage'],
    ['un défaut de requête', 'const { limit = 200 } = query;', 'réglage'],
    ['un montant converti puis comparé', 'if (Number(amount) > 50_000) raise();', 'seuil'],
    ['un montant exact comparé', "if (compareExact(amount, '50000') > 0) raise();", 'seuil'],
    ['un montant dans une requête', 'sql`SELECT id FROM t WHERE amount > 50000`;', 'seuil'],
    ['une durée calculée dans une requête', 'sql`now() - make_interval(days => 30)`;', 'durée'],
    ['une unité supposée par condition', "const unit = meter ? meter : 'KM';", 'valeur supposée'],
    ['une unité par défaut', "const label = (meter = 'KM') => meter;", 'valeur supposée'],
    ['un réglage lu ailleurs et supposé', "const host = env['API_HOST'] ?? 'api';", 'valeur supposée'],
    ['une borne avec son message', "const name = z.string().max(200, 'trop long');", 'borne'],
    ['un minuteur', 'setTimeout(retry, 5000);', 'délai'],
  ])('refuse %s', (_case, source, kind) => {
    expect(found(source)).toEqual([kind]);
  });

  it('refuse une longueur de champ écrite dans un écran', () => {
    const screen = 'export const X = () => <><input maxLength={120} /><input max="366" /><input min={0} max={limit} /></>;';
    expect(hardcodedValues('apps/web/src/essai.tsx', screen)).toMatchObject([{ kind: 'borne' }, { kind: 'borne' }]);
  });

  it('accepte ce qui vient d’ailleurs, zéro et un, les conversions et les mots du code', () => {
    const source = `const daySeconds = 86_400;
      const retryDelay = settings.mail.retryDelay;
      const empty = { count: 0, firstDay: 1, scope: 'ALL', zone: 'UTC', unit: 'KM' };
      if (names.length > 1 || names.length === 2 || age.days > policy.days) raise(name ?? 'aucun');
      const label = z.string().min(1).max(textLimits.name);`;
    expect(found(source)).toEqual([]);
  });

  it('refuse une exception qui ne sert plus', () => {
    const useless = { file: 'modules/essai/src/essai.ts', found: 'x', reason: 'essai' };
    expect(hardcodedValueFaults(root, [], [useless])).toEqual(['modules/essai/src/essai.ts : exception inutile « x »']);
  });

  it('le dépôt n’en contient aucune', () => {
    expect(hardcodedValueFaults(root, repositoryFiles(root))).toEqual([]);
  });
});

describe('migrations', () => {
  const a = 'database/migrations/socle/20260101000000_a.sql';
  const b = 'database/migrations/socle/20260102000000_b.sql';

  it('accepte une migration nouvelle et enregistrée', () => {
    expect(migrationFaults({ [a]: '1', [b]: '2' }, { [a]: '1', [b]: '2' }, { [a]: '1' })).toEqual([]);
  });

  it.each([
    ['modifiée', { [a]: '9' }, { [a]: '1' }, {}],
    ['supprimée', {}, { [a]: '1' }, {}],
    ['modifiée avec son empreinte locale', { [a]: '9' }, { [a]: '9' }, { [a]: '1' }],
    ['supprimée avec son empreinte locale', {}, {}, { [a]: '1' }],
    ['sans empreinte', { [a]: '1' }, {}, {}],
  ])('refuse une migration %s', (_case, current, recorded, published) => {
    expect(migrationFaults(current, recorded, published)).toHaveLength(1);
  });

  it('refuse un numéro en double entre deux dossiers, et un nom sans numéro', () => {
    const twin = a.replace('socle', 'assets');
    const unnamed = 'database/migrations/socle/init.sql';
    const files = { [a]: '1', [twin]: '2', [unnamed]: '3' };
    expect(migrationFaults(files, files, {})).toHaveLength(2);
  });

  it.each([
    'database/migrations/20260103000000_c.sql',
    'database/migrations/socle/suite/20260103000000_c.sql',
    'database/migrations/socle/20260103000000_c.SQL',
    'database/migrations/socle/20260103000000_c.sql.txt',
  ])("refuse l'emplacement ou le nom %s, que dbmate ignorerait", (file) => {
    expect(migrationFaults({ [file]: '1' }, { [file]: '1' }, {})).toEqual([
      `${file} : seul database/migrations/<dossier>/<fichier>.sql est lu par dbmate`,
    ]);
  });

  it('refuse un fichier SQL hors de database/migrations, sauf les rôles et les essais du cadrage', () => {
    const allowed = [a, 'database/roles.sql', 'docs/gate-0/essai-pile/roles.sql', 'tools/database.ts'];
    expect(strayMigrationFaults(allowed)).toEqual([]);
    expect(strayMigrationFaults(['modules/assets/migrations/20260103000000_c.sql', 'database/20260103000000_c.sql'])).toHaveLength(2);
  });
});

describe('secrets', () => {
  // Assemblés ici pour que ce fichier ne contienne lui-même aucun faux secret.
  const fake = 'a1B2c3D4'.repeat(8);
  it.each([
    ['clé privée', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')],
    ['clé AWS', `AKIA${'A1B2C3D4'.repeat(2)}`],
    ['jeton GitHub', `ghp_${fake}`],
    ['jeton npm', `npm_${fake.slice(0, 36)}`],
    ['jeton Slack', `xoxb-${fake}`],
    ['clé Google', `AIza${fake.slice(0, 35)}`],
    ['clé de service', `sk-${fake}`],
    ['jeton JWT', `eyJ${fake}.eyJ${fake}.${fake}`],
    ['mot de passe dans une adresse', `postgresql://nt_app:${fake}@127.0.0.1/nexttransit`],
    ['mot de passe SQL', `ALTER ROLE nt_app PASSWORD '${fake}'`],
    ['valeur secrète écrite en clair', `const password = '${fake}';`],
    ['valeur secrète dans un fichier de variables', `VALKEY_PASSWORD=${fake}`],
  ])('refuse une %s', (name, content) => {
    expect(secretFaults('exemple.txt', `première ligne\n${content}`)).toContain(`exemple.txt:2 : ${name}`);
  });

  it.each([
    ['compose.yaml', `password: ${fake}`],
    ['compose.yaml', `      POSTGRES_PASSWORD: ${fake}`],
    ['compose.yaml', `  POSTGRES_PASSWORD: "${fake}"`],
    ['compose.yaml', ['  POSTGRES_PASSWORD: ${POSTGRES_PASSWORD', `:-${fake}}`].join('')],
    ['compose.yml', `      - POSTGRES_PASSWORD=${fake}`],
    ['compose.yml', `      - "POSTGRES_PASSWORD=${fake}"`],
    ['demarrer.sh', `export DB_PASSWORD=${fake}`],
    ['credentials', `aws_secret_access_key = ${fake}`],
    ['README.md', `aws_secret_access_key = ${fake}`],
    ['reglages.ini', `mot_de_passe = ${fake}`],
  ])('refuse dans %s : %s', (file, line) => {
    expect(secretFaults(file, `première ligne\n${line}`).length).toBeGreaterThan(0);
    expect(secretFaults(file, `première ligne\n${line}`)[0]).toContain(`${file}:2 : `);
  });

  it('accepte les variables et les mots sans valeur secrète en YAML', () => {
    const lines = [
      'password: ${VARIABLE}',
      'POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?lancer pnpm db:init}',
      '- POSTGRES_PASSWORD=${POSTGRES_PASSWORD}',
      'token: ${{ secrets.GITHUB_TOKEN }}',
      'id-token: write',
      'password:',
      'js-tokens: 4.0.0',
      'POSTGRES_PASSWORD_FILE: /run/secrets/postgres',
    ];
    for (const line of lines) expect(secretFaults('compose.yaml', line), line).toEqual([]);
    expect(secretFaults('demarrer.sh', 'export DB_PASSWORD=${DB_PASSWORD}')).toEqual([]);
    expect(secretFaults('types.ts', 'interface Login {\n  password: string;\n}')).toEqual([]);
  });

  it('accepte une variable', () => {
    const line = 'url = `redis://:${password}@127.0.0.1`; POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?absent}';
    expect(secretFaults('exemple.ts', line)).toEqual([]);
  });

  it("limite l'exception des essais du cadrage à leur dossier et à leur valeur", () => {
    const line = (value: string) => `CREATE ROLE x PASSWORD '${value}'`;
    expect(secretFaults('docs/gate-0/essai-pile/roles.sql', line('essai'))).toEqual([]);
    expect(secretFaults('docs/gate-0/essai-pile/roles.sql', line('autre'))).toHaveLength(1);
    expect(secretFaults('database/roles.sql', line('essai'))).toHaveLength(1);
  });
});

describe('dépendances', () => {
  const inputs = (dependencies: Record<string, string>, lockfile = ''): DependencyInputs => ({
    approvedList: '## 3. Bibliothèques\n| Base | `pg`, `zod` | 8.23.1, 4.6.7 | MIT |\n`sharp`\n## 4. Suite\n| `exceljs` |',
    register: '`pg` `zod` `sharp` `exceljs` `@types/pg` `@types/autre` `@eslint/js` `@nexttransit/domain`',
    lockfile,
    manifests: [{ name: 'essai', dependencies }],
  });

  it('accepte la liste, ses compagnons et les paquets du dépôt', () => {
    const allowed = {
      pg: '8.23.1',
      '@types/pg': '8.23.1',
      '@eslint/js': '10.0.1',
      '@nexttransit/domain': 'workspace:*',
    };
    expect(dependencyFaults(inputs(allowed))).toEqual([]);
  });

  it.each([
    ['un paquet cité hors des tableaux de la partie 3', { sharp: '0.35.6' }, 'absent de la liste'],
    ['un paquet écarté', { exceljs: '4.4.0' }, 'absent de la liste'],
    ["les types d'un paquet hors liste", { '@types/autre': '1.0.0' }, 'absent de la liste'],
    ['une plage de versions', { pg: '^8.23.1' }, 'version non figée'],
    ['une autre version que la liste', { pg: '8.0.0' }, 'la liste prévoit'],
  ])('refuse %s', (_case, dependencies, fault) => {
    const faults = dependencyFaults(inputs(dependencies));
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it('refuse un paquet absent du registre', () => {
    const faults = dependencyFaults({ ...inputs({ pg: '8.23.1' }), register: '' });
    expect(faults).toEqual(['essai → pg@8.23.1 : absent du registre']);
  });

  it('refuse sharp et libvips, même indirects', () => {
    const lockfile = "packages:\n\n  sharp@0.35.6:\n\n  '@img/sharp-libvips-linux-x64@1.3.0':\n";
    expect(dependencyFaults(inputs({}, lockfile))).toHaveLength(2);
  });
});

describe('projet Compose', () => {
  // Forme réelle de « docker compose ls --all --format json ».
  const project = (Name: string, ConfigFiles: string) => ({ Name, Status: 'exited(2)', ConfigFiles });

  it('accepte un projet absent, ou lancé depuis ce dossier', () => {
    expect(foreignProjectFaults([], root)).toEqual([]);
    expect(foreignProjectFaults([project('autre', '/ailleurs/compose.yaml')], root)).toEqual([]);
    expect(foreignProjectFaults([project('nexttransit', composeFile(root))], root)).toEqual([]);
  });

  it("refuse le projet d'un autre dossier, même ajouté au nôtre", () => {
    const other = composeFile(join(root, '..', 'autre-copie'));
    for (const files of [other, `${composeFile(root)},${other}`]) {
      const faults = foreignProjectFaults([project('nexttransit', files)], root);
      expect(faults).toHaveLength(1);
      expect(faults[0]).toContain(other);
    }
  });

  it('pnpm db:init fait ce contrôle avant de créer .env ou de lancer Docker', () => {
    const script = readFileSync(join(root, 'tools/db-init.ts'), 'utf8');
    const position = (text: string) => script.indexOf(text);
    expect(position('foreignProjectFaults(')).toBeGreaterThan(0);
    expect(position('foreignProjectFaults(')).toBeLessThan(position('writeFileSync(envFile'));
    expect(position('foreignProjectFaults(')).toBeLessThan(position("'up'"));
  });
});
