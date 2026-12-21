// Aucun texte visible écrit en dur dans les écrans (document maître, §31.3) : tout passe par les catalogues fr, ar et en.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** Les écrans : tout fichier TSX de l'application web. */
export const isScreenFile = (file: string) => file.startsWith('apps/web/src/') && file.endsWith('.tsx');

/** Attributs qu'une personne lit ou entend (lecteur d'écran). */
const visibleAttributes = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);

/** Une lettre, dans n'importe quelle écriture : la ponctuation et les chiffres seuls ne sont pas du texte. */
const hasWords = (text: string) => /\p{L}/u.test(text);

const literalText = (node: ts.Node | undefined): string | null =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;

/** Textes écrits en dur dans un fichier TSX, avec leur ligne. */
export function hardcodedTextFaults(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const faults: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    faults.push(`${file}:${String(line)} : texte écrit en dur « ${text.trim().slice(0, 40)} »`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node) && hasWords(node.text)) report(node, node.text);
    // {'Texte'} ou {`Texte`} entre deux balises.
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) {
      const text = literalText(node.expression);
      if (text !== null && hasWords(text)) report(node, text);
    }
    if (ts.isJsxAttribute(node) && visibleAttributes.has(node.name.getText(tree))) {
      const value = node.initializer;
      const text = value && ts.isJsxExpression(value) ? literalText(value.expression) : literalText(value);
      if (text !== null && hasWords(text)) report(node, text);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return faults;
}

export function repositoryHardcodedTextFaults(root: string, files: string[]): string[] {
  return files
    .filter(isScreenFile)
    .flatMap((file) => hardcodedTextFaults(file, readFileSync(join(root, file), 'utf8')));
}
