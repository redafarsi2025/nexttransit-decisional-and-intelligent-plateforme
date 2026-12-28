import { textLimits, type AttachmentType } from '@nexttransit/contracts';

const extensions: Record<AttachmentType, readonly [string, ...string[]]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'application/pdf': ['.pdf'],
};

/**
 * Le nom à garder : sans dossier, sans caractère invisible (un caractère de sens d'écriture peut déguiser « exe.fdp » en
 * « pdf.exe »), et avec l'extension de son type réel.
 */
export function storedName(given: string, type: AttachmentType): string {
  const name = (given.split(/[/\\]/).at(-1) ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  const [usual] = extensions[type];
  const own = extensions[type].find((extension) => name.toLowerCase().endsWith(extension));
  const base = own ? name.slice(0, -own.length) : name;
  // Coupé par caractères entiers : jamais au milieu d'un caractère codé sur deux.
  let kept = '';
  for (const character of base) {
    if (kept.length + character.length + usual.length > textLimits.fileName) break;
    kept += character;
  }
  // Un nom vide, ou fait de la seule extension : le fichier garde celle de son type.
  return `${kept.trim() || '-'}${usual}`;
}
