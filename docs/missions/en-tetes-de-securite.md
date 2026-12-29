# En-têtes de sécurité des pages

| Champ | Valeur |
|---|---|
| Agent | Socle |
| Origine | Demande du porteur du 28/12/2026 (« il nous faut toujours mieux sécuriser notre plateforme »), après une relecture de `proxy.ts` |
| Menace | T-13, texte injecté dans l'interface (`docs/gate-0/03-modele-de-menace.md`) ; la réponse prévue à l'étape 1 n'était pas livrée |
| À confirmer | Par Redha : le choix ci-dessous |

## But

Une seconde barrière. Si un texte piégé entrait un jour dans une page malgré l'échappement de React, le navigateur refuserait d'exécuter son script, et ses appels et formulaires vers un autre site. Les droits restent vérifiés par l'API, jamais par `proxy.ts`.

## Ce qui est livré

| Réponse | En-têtes |
|---|---|
| Pages | Politique de contenu avec un code tiré au hasard à chaque visite : seuls nos scripts s'exécutent ; tout vient de notre serveur ; aucun formulaire ni appel vers un autre site ; aucune page montrée dans un autre site |
| Fichiers du site, service worker, processus de la carte | La même politique, sans aucun script dans la page |
| Pages et fichiers du site | `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy` |
| API | `X-Content-Type-Options` et `Cache-Control: no-store` sur toutes les réponses, adresse inconnue et corps illisible compris ; les fichiers joints gardent leur politique plus stricte (3.36) |

## Le choix : un code par visite

La solution courte, autoriser tout script écrit dans la page (`unsafe-inline`), ne protège pas d'un script injecté. Le code par visite le fait, mais demande que le serveur prépare chaque page au moment de la visite. Nos pages sont des cadres vides, remplis ensuite par l'API : 15 à 30 ms par page, mesurées en local. La base n'est pas lue.

`zod` essayait d'évaluer du code au démarrage de chaque page, sans effet visible mais avec une violation en console. `apps/web/src/instrumentation-client.ts` le lui interdit : la console ne montre plus que de vrais défauts. `zod`, déjà au registre des dépendances, devient une dépendance directe du site.

## Limites

- Une adresse de page qui contient un point saute `proxy.ts` : la page s'affiche sans script. Aucune de nos adresses n'en contient.
- `Strict-Transport-Security` se pose sur le relais (`infra/trial/Caddyfile`, un jour seulement). Durée longue à fixer avec le nom de domaine définitif.
- Un texte piégé pourrait encore faire changer le navigateur de page (`<meta http-equiv="refresh">`) : aucune politique de contenu ne l'empêche. React échappe les textes avant.
- La page d'erreur générale de Next (panne du site lui-même) est préparée d'avance : elle devrait s'afficher sans mise en forme. Non provoqué.
- Les redirections que Next fait seul (double barre, par exemple) n'ont pas ces en-têtes. Elles n'ont rien à afficher.
- Aucun essai automatique ne garde le réglage de `zod` : s'il disparaissait, la violation reviendrait en console, sans rien casser.
- Aucun rapport de violation n'est envoyé au serveur.
- Essayé dans Chromium seulement.
