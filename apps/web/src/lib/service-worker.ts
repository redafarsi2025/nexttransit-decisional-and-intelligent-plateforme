// Garde la page de saisie sur le téléphone, pour l'ouvrir sans réseau (public/sw.js). En développement, rien n'est gardé :
// les fichiers changent à chaque sauvegarde.
export function keepPage() {
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready)
    .then(({ active }) => {
      const loaded = performance.getEntriesByType('resource').map(({ name }) => name);
      active?.postMessage({ kind: 'keep', page: window.location.pathname, files: loaded.filter((name) => name.startsWith(`${window.location.origin}/_next/static/`)) });
    })
    // Sans service worker, la page garde quand même ses saisies ; elle ne s'ouvre seulement pas sans réseau.
    .catch(() => undefined);
}
