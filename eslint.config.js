import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Un texte lu par une personne, écrit dans le code au lieu de messages/.
const text = 'Literal[value=/\\p{L}/u]';
const template = 'TemplateLiteral > TemplateElement[value.raw=/\\p{L}/u]';
const readAttributes =
  'JSXAttribute[name.name=/^(placeholder|title|alt|label|aria-(label|description|placeholder|roledescription|valuetext))$/]';
const branches = ':matches(ConditionalExpression, LogicalExpression)';
const hardCodedText = [
  'JSXText[value=/\\p{L}/u]',
  `${readAttributes} > ${text}`,
  ...[text, template, `${branches} > ${text}`, `${branches} > ${template}`].map(
    (found) => `:matches(JSXElement, JSXFragment, ${readAttributes}) > JSXExpressionContainer > ${found}`,
  ),
].map((selector) => ({ selector, message: 'Texte en dur : passer par messages/.' }));

// Le contrôle des frontières lit les imports écrits en clair : ceux-ci lui échapperaient.
const hiddenImports = [
  'CallExpression[callee.name="require"]:not([arguments.0.type="Literal"])',
  'MemberExpression[object.name="module"][property.name="require"]',
  'MemberExpression[object.name="module"][computed=true]',
  'ImportExpression[source.type!="Literal"]',
  'ImportDeclaration[source.value=/^(node:)?module$/]',
  ':matches(Identifier[name=/^(createRequire|getBuiltinModule)$/], Literal[value=/^(createRequire|getBuiltinModule)$/])',
].map((selector) => ({ selector, message: 'Import invisible pour le contrôle des frontières.' }));

// Le client d'une transaction se pose une fois, dans withTenant : le changer en route ouvrirait un autre client.
// PostgreSQL ignore la casse du nom, et set_config l'accepte en morceaux.
const setting = '/app\\W*tenant_id|set_config|\\bset\\s+(local|session)\\b/i';
const tenantContext = [
  `Literal[value=${setting}]`,
  `TemplateElement[value.raw=${setting}]`,
].map((selector) => ({ selector, message: 'Contexte du client : passer par withTenant et activeTenant.' }));

export default defineConfig(
  { ignores: ['**/dist/', '**/.next/', '**/next-env.d.ts', 'coverage/', 'docs/', 'tests/fixtures/'] },
  js.configs.recommended,
  // Aucune règle ne se désactive dans un fichier : un tel commentaire est sans effet et fait échouer verify.
  { linterOptions: { noInlineConfig: true } },
  {
    // Types lus par l'analyse : refuse « any » et toute promesse oubliée.
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // NestJS décrit ses modules par des classes vides décorées.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    },
  },
  {
    // Le service worker de la saisie terrain : le navigateur le lit tel quel, avec ses propres noms.
    files: ['apps/web/public/sw.js'],
    languageOptions: {
      globals: Object.fromEntries(['self', 'caches', 'fetch', 'URL', 'Response', 'setTimeout'].map((name) => [name, 'readonly'])),
    },
  },
  {
    files: ['{apps,packages,modules}/**'],
    rules: { 'no-restricted-syntax': ['error', ...hiddenImports, ...tenantContext] },
  },
  {
    // Chaque bloc remplace le précédent pour ses fichiers : les listes sont donc reprises.
    files: ['packages/database/**'],
    rules: { 'no-restricted-syntax': ['error', ...hiddenImports] },
  },
  {
    files: ['{apps,packages,modules}/**/*.{tsx,jsx}'],
    rules: { 'no-restricted-syntax': ['error', ...hiddenImports, ...tenantContext, ...hardCodedText] },
  },
);
