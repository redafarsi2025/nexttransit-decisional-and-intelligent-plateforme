// Chaque contrôle de « pnpm verify » doit refuser la faute qu'il surveille.
import { globSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { boundaryFaults } from '../tools/checks/boundaries.ts';
import { dependencyFaults, type DependencyInputs } from '../tools/checks/dependencies.ts';
import { disabledTestFaults } from '../tools/checks/disabled-tests.ts';
import { migrationFaults } from '../tools/checks/migrations.ts';
import { secretFaults } from '../tools/checks/secrets.ts';
import { icuParameters, translationFaults } from '../tools/checks/translations.ts';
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
  ])('refuse %s', async (_case, code, file, rule) => {
    expect(await rulesBrokenBy(code, file)).toContain(rule);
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
      'apps/web/src/database.ts : site-sans-base',
      'apps/web/src/indirect.ts : site-sans-base',
      'apps/web/src/module.ts : site-sans-base',
      'modules/maintenance/src/index.ts : module-interne',
      'packages/domain/src/index.ts : domaine-seul',
      'packages/shared/src/module.ts : paquet-commun',
    ]);
    expect(faults.filter((fault) => fault.endsWith('domaine-seul'))).toHaveLength(2);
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
  ])('refuse %s', (_case, ar, fault) => {
    const faults = translationFaults({ fr: same, ar, en: same });
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it('lit les paramètres imbriqués et ignore le texte entre apostrophes', () => {
    expect(icuParameters("{n, plural, other {{nom} a # actifs}} le {d, date, short} '{texte}' l''eau")).toEqual(
      ['d:date', 'n:plural', 'nom'],
    );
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
