// QR code d'un texte, calculé ici, dans le navigateur : le lien `otpauth://` contient le secret du second
// facteur, il ne part donc vers aucun service ni aucune image distante.
import { encode } from 'uqr';

/** Marge blanche autour du code, en modules : quatre selon la norme ISO/IEC 18004, pour que tout lecteur le trouve. */
export const quietZone = 4;

export interface QrDrawing {
  /** Côté du carré, en modules, marge comprise. */
  size: number;
  /** Tracé SVG des modules sombres, un rectangle par suite de modules sombres d'une même ligne. */
  path: string;
}

/**
 * Dessine `text` en QR code. Correction d'erreur M (15 %) : le code reste lisible sur un écran un peu sale ou
 * reflétant, sans devenir trop dense pour un lien `otpauth://` d'environ 150 caractères.
 */
export function drawQr(text: string): QrDrawing {
  const { data, size } = encode(text, { ecc: 'M', border: quietZone });
  const runs: string[] = [];
  data.forEach((row, y) => {
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < size && row[x]) x += 1;
      const width = String(x - start);
      runs.push(`M${String(start)} ${String(y)}h${width}v1h-${width}z`);
    }
  });
  return { size, path: runs.join('') };
}
