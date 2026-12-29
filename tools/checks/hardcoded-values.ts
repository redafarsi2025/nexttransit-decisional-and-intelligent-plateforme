// Aucune valeur écrite en dur dans le code du produit (instruction 5 du projet). Une valeur a une seule place :
// - le client règle ses seuils, ses montants et ses délais ; sans réglage, la fonction n'alerte pas ;
// - l'exploitant règle les comptes, l'envoi et les valeurs proposées dans packages/settings/platform.json ;
// - les adresses et les secrets viennent des variables d'environnement ;
// - les bornes de saisie sont dans packages/contracts/src/limits.ts, les mêmes que celles de la base.
// Le contrôle ne lit que la forme du code : il arrête les cas courants, la revue reste nécessaire pour les autres.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { isTestFile } from './disabled-tests.ts';

/** Une vraie constante que le contrôle prendrait pour un réglage, avec la raison qui l'autorise à rester. */
interface Exception {
  file: string;
  /** Le texte signalé, tel que la faute le cite. */
  found: string;
  reason: string;
}

export const exceptions: readonly Exception[] = [
  {
    file: 'apps/api/src/errors.filter.ts',
    found: "[status, statusCode].find((value) => typeof value === 'number') ?? 500",
    reason: 'code HTTP d’une erreur imprévue',
  },
  { file: 'apps/web/next.config.ts', found: "'127.0.0.1'", reason: 'nom fixe du poste lui-même, pas une adresse à régler' },
  { file: 'apps/web/next.config.ts', found: '`localhost:${', reason: 'nom fixe du poste lui-même, pas une adresse à régler' },
  { file: 'apps/workers/src/mail-sender.ts', found: "'127.0.0.1'", reason: 'seul hôte sans TLS : le poste lui-même' },
  { file: 'apps/workers/src/mail-sender.ts', found: "'localhost'", reason: 'seul hôte sans TLS : le poste lui-même' },
  { file: 'apps/workers/src/flespi.ts', found: "'127.0.0.1'", reason: 'seul hôte sans TLS : le poste lui-même, pour les essais' },
  { file: 'apps/workers/src/flespi.ts', found: "'localhost'", reason: 'seul hôte sans TLS : le poste lui-même, pour les essais' },
  {
    file: 'apps/workers/src/mail-sender.ts',
    found: "'SMTP_URL doit avoir la forme smtps://hôte:port, sans autre réglage'",
    reason: 'forme attendue, citée dans l’erreur de démarrage',
  },
  {
    file: 'packages/calculation-engine/src/service-due.ts',
    found: 'farthestDays = 36_500',
    reason: 'un siècle : garde le calcul d’une date projetée dans le calendrier, sans décider d’aucune échéance',
  },
  { file: 'modules/identity/src/assumptions.ts', found: 'memoryCost: 19_456', reason: 'Argon2id : imposé par la contrainte de la base' },
  { file: 'modules/identity/src/assumptions.ts', found: 'timeCost: 2', reason: 'Argon2id : imposé par la contrainte de la base' },
  { file: 'modules/identity/src/second-factor.ts', found: 'sealed.length < 30', reason: 'forme du secret chiffré : version, vecteur et sceau AES-GCM' },
  { file: 'modules/identity/src/second-factor.ts', found: '`otpauth://totp/${', reason: 'protocole lu par les applications d’authentification' },
  { file: 'modules/evidence/src/file-content.ts', found: 'body.length >= 14', reason: 'longueur de l’en-tête JFIF, norme du format JPEG' },
  { file: 'modules/evidence/src/file-content.ts', found: 'body.length >= 12', reason: 'longueur de l’en-tête Adobe, norme du format JPEG' },
  { file: 'modules/ingestion/src/values.ts', found: 'hours > 14', reason: 'plus grand décalage horaire réel, ISO 8601' },
  { file: 'modules/ingestion/src/values.ts', found: 'minutes > 59', reason: 'minutes d’un décalage horaire, ISO 8601' },
  { file: 'modules/ingestion/src/values.ts', found: 'size = 2', reason: 'chiffres d’un jour ou d’un mois, ISO 8601' },
  {
    file: 'apps/web/src/components/fleet/site-map.tsx',
    found: '"https://www.openstreetmap.org/copyright"',
    reason: 'lien exigé par la licence des données de la carte (ODbL)',
  },
];

/** Le seul fichier de code qui porte des bornes. */
const limitsFile = 'packages/contracts/src/limits.ts';
export const isProductCode = (file: string) =>
  /^(?:apps|modules|packages)\/.+\.tsx?$/.test(file) && !file.endsWith('.d.ts') && file !== limitsFile;

/** « ALL » est le lek, mais aussi un mot du code : « tous ». */
const currencies = new Set(Intl.supportedValuesOf('currency').filter((code) => code !== 'ALL'));
const timeZones = new Set(Intl.supportedValuesOf('timeZone'));

/** Une adresse, une boîte, une devise ou un fuseau : ce qu'un texte littéral ne doit jamais nommer. */
function forbiddenText(text: string): string | null {
  if (/\b[a-z][a-z0-9+.-]*:\/\/[^\s/$]/i.test(text) && !text.startsWith('http://www.w3.org/')) return 'adresse';
  if (/\b\d{1,3}(?:\.\d{1,3}){3}\b|\blocalhost\b/i.test(text)) return 'adresse';
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text)) return 'adresse e-mail';
  if (currencies.has(text)) return 'devise';
  if (timeZones.has(text) && text !== 'UTC') return 'fuseau horaire';
  if (/\bLIMIT (?!1\b)\d/.test(text)) return 'borne';
  if (/\b\w*(?:amount|cost|price|days|hours|count|total|value)\s*[<>]=?\s*(?:[2-9]|\d{2,})/i.test(text)) return 'seuil';
  if (/\bmake_interval\(\w+ => (?!1\b)\d/i.test(text)) return 'durée';
  if (/\binterval '(?!1 )\d+ [a-z]+'/i.test(text)) return 'durée';
  return null;
}
/** Les fonctions qui reçoivent la longueur admise d'un texte. */
const textReaders = /^(?:line|textLine|optionalTextLine|paragraph|optionalParagraph|text)$/;

/** Un nom qui annonce un réglage : durée, délai, seuil, plafond, essais, montant… */
const settingName =
  /(?:seconds|minutes|hours|days|weeks|months|millis|ms|ttl|timeout|delay|deadline|expiry|lifetime|interval|duration|attempts|retry|retries|backoff|limit|threshold|budget|quota|ceiling|tolerance|margin|notice|max|maximum|min|minimum|size|count|rate|ratio|percent|price|cost|amount|port|connections|concurrency|codes|age|token|idle|pair|network|mailbox|subject|horizon)$/i;
/** Une conversion (`daySeconds = 86_400`) n'est pas un réglage. */
const conversionName = /^(?:second|minute|hour|day|week)(?:Seconds|Minutes|Hours|Length|Ms)?$/;
const announcesSetting = (name: string) => settingName.test(name) && !conversionName.test(name);
/** Une unité supposée à la place de celle qui manque fausse tous les calculs d'un engin suivi en heures. */
const units = new Set(['KM', 'H', 'HOURS', 'CYCLE', 'CYCLES']);

const comparisons = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);
const fallbacks = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

/** Le nombre qu'une expression écrit en clair (`5 * 60`, `-3`, `(12)`), ou `null` si elle dépend d'autre chose. */
function literalNumber(node: ts.Node | undefined): number | null {
  if (!node) return null;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literalNumber(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return literalNumber(node.operand);
  // Un montant exact s'écrit en texte : compareExact(amount, '50000').
  if (ts.isStringLiteral(node)) return /^-?\d+(?:\.\d+)?$/.test(node.text) ? Number(node.text) : null;
  if (ts.isBinaryExpression(node)) {
    const [left, right] = [literalNumber(node.left), literalNumber(node.right)];
    return left === null || right === null ? null : Math.max(left, right);
  }
  return null;
}
/** Zéro et un disent « aucun », « vide » ou « le premier » : ce ne sont pas des réglages. */
const isValue = (number: number | null) => number !== null && Math.abs(number) > 1;

function lastName(node: ts.Node): string {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  // Number(amount) > 50_000
  if (ts.isCallExpression(node) && node.arguments[0]) return lastName(node.arguments[0]);
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : '';
}

/** `age.days >= 30`, `text.length > 200` ; une longueur comparée à deux dit « plusieurs », pas une borne. */
function isThreshold(named: ts.Node, value: ts.Node): boolean {
  const [name, number] = [lastName(named), literalNumber(value)];
  return name === 'length' ? number !== null && number > 2 : announcesSetting(name) && isValue(number);
}

/** Les valeurs écrites en dur dans un fichier de code, avec leur ligne. */
export function hardcodedValues(file: string, source: string): { line: number; kind: string; found: string }[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const values: { line: number; kind: string; found: string }[] = [];
  const report = (node: ts.Node, kind: string) => {
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    values.push({ line, kind, found: node.getText(tree).replace(/\s+/g, ' ').slice(0, 80) });
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && !ts.isImportDeclaration(node.parent)) {
      const kind = forbiddenText(node.text);
      if (kind) report(node, kind);
    }
    // const retryDelay = 5 ; { attempts: 5 } ; (max = 500) => … ; { limit = 200 } = query ; restDays: [5, 6]
    if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isParameter(node) || ts.isPropertyDeclaration(node) || ts.isBindingElement(node)) {
      const written = node.initializer && ts.isArrayLiteralExpression(node.initializer) ? [...node.initializer.elements] : [node.initializer];
      if (announcesSetting(lastName(node.name)) && written.some((one) => isValue(literalNumber(one)))) report(node, 'réglage');
      // (meter = 'KM') => …
      const supposed = (ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer && ts.isStringLiteral(node.initializer);
      if (supposed && units.has(node.initializer.text)) report(node, 'valeur supposée');
    }
    // meter ? meter : 'KM' ; un choix entre deux unités écrites, lui, ne suppose rien
    if (ts.isConditionalExpression(node)) {
      const [yes, no] = [node.whenTrue, node.whenFalse].map((one) => (ts.isStringLiteral(one) ? one.text : null));
      if (!ts.isConditionalExpression(node.whenFalse) && (yes === null) !== (no === null) && units.has(yes ?? no ?? '')) report(node, 'valeur supposée');
    }
    if (ts.isBinaryExpression(node)) {
      // text.length > 200 ; age.days >= 30
      const compared = comparisons.has(node.operatorToken.kind);
      if (compared && isThreshold(node.left, node.right)) report(node, 'seuil');
      if (compared && isThreshold(node.right, node.left)) report(node, 'seuil');
      // meter ?? 'KM' ; process.env['PORT'] || 3000 : une valeur supposée à la place de celle qui manque
      if (fallbacks.has(node.operatorToken.kind)) {
        const fromEnvironment = /\benv\b/.test(node.left.getText(tree));
        const text = ts.isStringLiteral(node.right) ? node.right.text : '';
        if (isValue(literalNumber(node.right)) || units.has(text) || (fromEnvironment && text !== '')) report(node, 'valeur supposée');
      }
    }
    if (ts.isCallExpression(node)) {
      const name = lastName(node.expression);
      // z.string().max(200) ; setTimeout(f, 5000)
      if (['max', 'min', 'length', 'gte', 'lte'].includes(name) && node.arguments.length > 0 && lastName((node.expression as ts.PropertyAccessExpression).expression) !== 'Math' && isValue(literalNumber(node.arguments[0]))) {
        report(node.arguments[0] ?? node, 'borne');
      }
      // compareExact(amount, '50000')
      if (/^compare/.test(name) && node.arguments.some((one) => isValue(literalNumber(one)))) report(node, 'seuil');
      const last = node.arguments.at(-1);
      if (last && textReaders.test(name) && isValue(literalNumber(last))) report(last, 'borne');
      if (['setTimeout', 'setInterval'].includes(name) && isValue(literalNumber(node.arguments[1]))) report(node, 'délai');
    }
    if (ts.isJsxAttribute(node) && ['max', 'min', 'maxLength', 'minLength'].includes(node.name.getText(tree))) {
      const value = node.initializer;
      const bound = value && ts.isStringLiteral(value) ? Number.parseFloat(value.text) : value && ts.isJsxExpression(value) ? literalNumber(value.expression) : null;
      if (isValue(bound)) report(node, 'borne');
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return values;
}

export function hardcodedValueFaults(root: string, files: string[], allowed: readonly Exception[] = exceptions): string[] {
  const used = new Set<Exception>();
  const faults: string[] = [];
  for (const file of files.filter(isProductCode)) {
    const source = readFileSync(join(root, file), 'utf8');
    if (isTestFile(file, source)) continue;
    for (const { line, kind, found } of hardcodedValues(file, source)) {
      const exception = allowed.find((one) => one.file === file && one.found === found);
      if (exception) used.add(exception);
      else faults.push(`${file}:${String(line)} : ${kind} en dur « ${found} »`);
    }
  }
  const useless = allowed.filter((one) => !used.has(one));
  return [...faults, ...useless.map(({ file, found }) => `${file} : exception inutile « ${found} »`)];
}
