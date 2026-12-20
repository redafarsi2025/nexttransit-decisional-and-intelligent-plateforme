import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cruise, type ICruiseResult, type IForbiddenRuleType } from 'dependency-cruiser';

// Les imports que cette analyse ne peut pas suivre (createRequire, import() calculé) sont refusés par ESLint.
const rules: IForbiddenRuleType[] = [
  {
    name: 'module-interne',
    comment: "Un module n'importe pas un autre module : il passe par packages/contracts",
    severity: 'error',
    from: { path: '^modules/([^/]+)/' },
    to: { path: '^modules/', pathNot: '^modules/$1/' },
  },
  {
    name: 'entree-de-module',
    comment: "Une application n'utilise que l'entrée publique d'un module",
    severity: 'error',
    from: { path: '^apps/' },
    to: { path: '^modules/', pathNot: '^modules/[^/]+/(src|dist)/index\\.' },
  },
  {
    name: 'paquet-commun',
    comment: "Un paquet commun ne dépend ni d'un module, ni d'une application",
    severity: 'error',
    from: { path: '^packages/' },
    to: { path: '^(modules|apps)/' },
  },
  {
    name: 'module-sans-application',
    comment: "Un module ne dépend pas d'une application",
    severity: 'error',
    from: { path: '^modules/' },
    to: { path: '^apps/' },
  },
  {
    name: 'entre-applications',
    comment: "Une application n'importe pas une autre application",
    severity: 'error',
    from: { path: '^apps/([^/]+)/' },
    to: { path: '^apps/', pathNot: '^apps/$1/' },
  },
  {
    name: 'domaine-seul',
    comment: 'packages/domain ne dépend de rien',
    severity: 'error',
    from: { path: '^packages/domain/', pathNot: '\\.test\\.ts$' },
    to: { pathNot: '^packages/domain/' },
  },
  {
    name: 'base-par-son-paquet',
    comment: 'Seul packages/database ouvre une connexion : partout ailleurs, withTenant pose le client',
    severity: 'error',
    from: { path: '^(apps|packages|modules)/', pathNot: '^packages/database/' },
    to: { path: '(^|/node_modules/)(pg|pg-[a-z-]+|kysely)(/|$)' },
  },
  {
    name: 'site-sans-base',
    comment: "Le site n'atteint ni la base, ni un module serveur, même par un paquet intermédiaire",
    severity: 'error',
    from: { path: '^apps/web/' },
    to: { path: '(^modules/|/node_modules/(pg|kysely|@nestjs)/|^(pg|kysely)$)', reachable: true },
  },
  {
    name: 'import-introuvable',
    comment: 'Un import non résolu échapperait aux règles précédentes',
    severity: 'error',
    from: {},
    to: { couldNotResolve: true },
  },
];

export async function boundaryFaults(root: string): Promise<string[]> {
  const folders = ['apps', 'packages', 'modules'].filter((name) => existsSync(join(root, name)));
  const { output } = await cruise(folders, {
    baseDir: root,
    validate: true,
    ruleSet: { forbidden: rules },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)\\.next/' },
    tsPreCompilationDeps: true, // voit aussi les « import type »
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  });
  const { summary } = output as ICruiseResult;
  if (summary.totalCruised === 0) return ['Aucun fichier analysé'];
  return summary.violations.map((v) => `${v.from} → ${v.to} : ${v.rule.name}`);
}
