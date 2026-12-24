# Aucune valeur écrite en dur

| Champ | Valeur |
|---|---|
| Agent | Socle, dans un fil cloud (étape 3) |
| Demande | Porteur, 24/12/2026 : « Assurez-vous qu'aucune valeur ou variable ne soit codée en dur » |
| Branche | `claude/project-thread-bwbtzg`, partie de `main` après la fusion de la 3.35 (`ba81fae`) |
| Contrôle | Agent séparé, le 24/12/2026 : rien de bloquant ; trois points importants et huit mineurs, corrigés ou écrits dans cette fiche |
| Portée | Tout le code de `apps`, `modules` et `packages` |

## Résultat du relevé

- Aucun mot de passe, clé, identifiant de client, fuseau ou devise n'était écrit dans le code.
- Aucun montant, plafond ou seuil d'alerte ne s'appliquait sans le client. Les 3.23, 3.25 et 3.35 attendent déjà ses réglages.
- Étaient en dur : durées et limites des comptes, essais d'envoi, politique d'alerte proposée (avec le week-end algérien pour tous les pays), compteur en km supposé quand personne ne le choisit, adresses du poste, repères de revue d'une décision, et plus de cent longueurs de champs répétées.

## Où écrire une valeur

| Valeur | Place | Qui la change |
|---|---|---|
| Seuil, montant, délai, plafond du métier | Base du client : politique, règles, plafonds, cibles, taux d'arrêt | Le client, à l'écran. Sans réglage, la fonction n'alerte pas |
| Comptes, tentatives, e-mails, file d'événements, taille des pages, valeurs **proposées** au client | `packages/settings/platform.json` | L'exploitant, ou son propre fichier par `PLATFORM_SETTINGS_FILE` |
| Plus petite et plus grande valeur admises d'un réglage | `packages/settings/bounds.json`, jamais remplacé par l'exploitant | Une demande de fusion |
| Adresses, ports, secrets | Variables d'environnement (`.env` sur le poste) | L'exploitant |
| Adresses du poste de développement | `infra/local-addresses.json` | Le développeur |
| Bornes de saisie : longueurs, plus grand nombre admis | `packages/contracts/src/limits.ts` ; un essai compare à la base celles qu'elle porte aussi | Une demande de fusion |
| Textes, et les nombres qu'ils citent | `apps/web/messages` en trois langues, avec un paramètre (`{textMax}`) | Une demande de fusion |

Un fichier de réglages absent, incomplet, illisible ou hors des bornes arrête le démarrage avec un message clair. L'API et le worker écrivent au démarrage le fichier qu'ils ont lu : les deux doivent recevoir le même `PLATFORM_SETTINGS_FILE`, sinon un e-mail annoncerait une autre durée que celle du lien.

Le site se construit avec `API_ORIGIN` et `WEB_ORIGIN`. Sans eux, il prend les adresses du poste : les donner avant toute mise en service.

## Ce qui change pour une personne

- Coût par usage d'un engin suivi en heures : il s'affiche en heures. Avant, l'écran supposait des km et ne trouvait rien. Un équipement qui a les deux compteurs reste en km si personne ne choisit.
- Règles et délais : les jours de repos ne sont proposés que pour un pays connu des réglages (l'Algérie). Ailleurs, rien n'est coché : la personne choisit, ou laisse vide si l'entreprise travaille tous les jours.
- Les autres valeurs sont les mêmes qu'avant.

## Contrôle automatique

`pnpm verify` a une étape de plus, « Valeurs en dur » (`tools/checks/hardcoded-values.ts`). Elle refuse une adresse, une boîte, une devise, un fuseau, un délai, un seuil, une borne ou une unité supposée. Une vraie constante s'ajoute à sa liste d'exceptions, avec sa raison ; une exception devenue inutile est refusée.

Limite : le contrôle lit les noms et la forme du code. Un seuil sous un nom qui n'annonce rien, ou dans un calcul, lui échappe ; la revue reste nécessaire. Il ne lit pas les migrations.

## Constantes qui restent, par famille

- **Unités et temps** : 60 secondes, 24 heures, 7 jours, centimes, pourcentages.
- **Protocoles** : codes HTTP, codes à six chiffres (RFC 6238), AES-GCM, SMTP, format des dates et des décalages horaires, XML du QR code.
- **Sécurité imposée par la base** : coût d'Argon2id, accès support de 72 heures au plus, dernière activité notée une fois par minute.
- **Garde-fous de saisie posés par la base** : longueurs, 90 jours au plus pour un report d'alerte, 24 heures par saisie de main-d'œuvre, années 1900 à 2200.
- **Calcul** : trois mesures au moins pour une tendance d'usure, arrondi au demi-centime, nombre de décimales affichées.
- **Technique** : lignes écrites par commande SQL, ordre de gravité, codes des rôles, permissions, règles, unités et étapes.
- **Écrans** : tailles et couleurs des dessins, douze derniers mois à l'ouverture d'un graphique, que la personne peut changer.
- **Essais et démonstration** : données fictives de `tests` et `tools/demo`, ports de `infra/compose`.

## Essai dans le navigateur

Le 24/12/2026, pile locale, site construit, Chromium par Playwright, trois clients de démonstration, en français, arabe et anglais, à 390 et 1280 px. Aucune erreur de console, aucun débordement.

| Geste | Résultat vu à l'écran |
|---|---|
| Règles et délais, client algérien sans politique confirmée | Valeurs proposées, marquées HYPOTHÈSE, vendredi et samedi cochés |
| Même page, client dont le pays est absent des réglages | Aucun jour coché, et l'écran invite à choisir ; la confirmation fonctionne |
| Coût par usage d'une pelle suivie en heures (FL-09) | Résultat en heures, 112 h entre les deux compteurs, sans choix à faire |
| Dossier prêt à décider | « Repères : 30 et 90 jours (HYPOTHÈSE SD-06) », valeur lue dans les réglages |
| API lancée sans `API_HOST` ni `API_PORT` | Refus de démarrer ; `pnpm db:init` les ajoute à `.env` |

## À confirmer

- **Redha (sécurité)** : les valeurs de `platform.json` sont celles de la 1.3, toujours HYPOTHÈSES. Les bornes de `bounds.json` sont nouvelles et proposées : 20 essais au plus par personne, une session de 30 jours au plus, un lien de récupération de 2 heures au plus. Sa fusion vaut accord pour les ajouts aux contrats : `limits.ts`, `suggestedPolicy` et `suggestedReviewDays` dans deux réponses, `meter` facultatif.
- **Akram (métier)** : un équipement à deux compteurs reste-t-il en km par défaut ? Quels jours de repos proposer dans les autres pays ?

## Au moment de mettre à jour un poste

Relancer `pnpm db:init` : l'API demande maintenant `API_HOST` et `API_PORT`, que cette commande ajoute à `.env`.
