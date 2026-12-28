// Ouvre la saisie terrain sans réseau (§9.6). Il ne garde que la page vide et ses fichiers, jamais une réponse de l'API :
// les données de la personne sont dans IndexedDB (src/lib/field-store.ts), effacées avec son accès.
const kept = 'nexttransit-page';
/** « /field », ou « /fr/field » : les autres pages demandent le réseau. */
const isFieldPage = (path) => /^(\/[a-z]{2})?\/field\/?$/.test(path);
const isStatic = (path) => path.startsWith('/_next/static/');
/** Attente avant d'ouvrir la page gardée, en millisecondes : `fieldWait.pageSeconds` dans packages/contracts. */
const patience = 4000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/**
 * Garde une version entière, la page et tous ses fichiers, ou rien : une page nouvelle avec des fichiers anciens ne
 * s'ouvrirait pas. La page lue ici peut être plus récente que celle qui demande : ses fichiers se lisent dans son texte.
 */
async function keep({ page, files }) {
  const response = await fetch(page, { cache: 'no-store' });
  if (!response.ok || response.redirected) return;
  const text = await response.clone().text();
  const named = [...text.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g)].map(([path]) => new URL(path, self.location.origin).href);
  const cache = await caches.open(kept);
  const required = [...new Set(named)];
  await Promise.all(required.map(async (url) => (await cache.match(url)) ?? cache.add(url)));
  // Les fichiers chargés plus tard par la page, comme la police d'une autre langue.
  await Promise.allSettled(files.map(async (url) => (await cache.match(url)) ?? cache.add(url)));
  await cache.put(page, response);
  const wanted = new Set([...required, ...files, new URL(page, self.location.origin).href]);
  for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request);
}
self.addEventListener('message', (event) => {
  if (event.data?.kind === 'keep' && isFieldPage(event.data.page)) event.waitUntil(keep(event.data).catch(() => undefined));
});

/** Le réseau d'abord ; la page gardée s'il ne répond pas à temps. */
async function openPage(request) {
  const cache = await caches.open(kept);
  const held = (await cache.match(request, { ignoreSearch: true })) ?? (await redirectToHeld(cache));
  const answer = fetch(request).then((response) => (response.status >= 500 && held ? held : response));
  if (!held) return answer;
  const late = new Promise((resolve) => setTimeout(() => resolve(held), patience));
  return Promise.race([answer.catch(() => held), late]);
}
/** « /field » sans langue, ou une autre langue : la page gardée, dans la sienne. */
async function redirectToHeld(cache) {
  const page = (await cache.keys()).find(({ url }) => isFieldPage(new URL(url).pathname));
  return page ? Response.redirect(page.url) : undefined;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (request.mode === 'navigate' && isFieldPage(pathname)) event.respondWith(openPage(request));
  // Le nom de ces fichiers change avec leur contenu : la copie gardée est toujours la bonne.
  else if (isStatic(pathname)) event.respondWith(caches.match(request).then((held) => held ?? fetch(request)));
});
