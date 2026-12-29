// Ce que le navigateur a le droit de faire de nos réponses (menace T-13, docs/gate-0/03-modele-de-menace.md). Une page
// n'exécute que les scripts marqués du code de sa réponse, tiré au hasard à chaque visite par src/proxy.ts.

const common = {
  'default-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'self'",
  'frame-src': "'none'",
  'frame-ancestors': "'none'",
};
const written = (rules: Record<string, string>) =>
  Object.entries(rules)
    .map(([name, value]) => `${name} ${value}`)
    .join('; ');

/** Tout ce qui n'est pas une page : fichiers, processus de la carte, service worker. */
export const filePolicy = written(common);

/**
 * Une page. Les images « blob: » sont les pièces jointes lues par l'API ; « data: », les icônes des feuilles de style.
 * En développement, React évalue du code et Next écrit ses styles dans la page.
 */
export function pagePolicy(nonce: string, development: boolean): string {
  return written({
    ...common,
    'script-src': `'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    'style-src': development ? "'self' 'unsafe-inline'" : `'self' 'nonce-${nonce}'`,
    'img-src': "'self' blob: data:",
    'worker-src': "'self'",
  });
}

/** Sur toutes les réponses du site, posés par next.config.ts. Celles de /api gardent les en-têtes de l'API. */
export const responseHeaders = {
  'Content-Security-Policy': filePolicy,
  // Pour un navigateur qui ne lit pas « frame-ancestors ».
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  // Nos adresses portent des jetons d'invitation et des identifiants : un autre site n'en reçoit rien. « no-referrer »
  // ferait envoyer une origine vide à certains envois, que l'API refuse.
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // La photo d'une pièce passe par le choix d'un fichier, qui ne demande pas ce droit.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
