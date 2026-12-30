# Système d'agents de développement

Ce document dit qui écrit quoi, qui contrôle, et comment le travail est assemblé. Il concerne la **construction** du produit. Les agents IA éventuels **dans** le produit relèvent du chapitre 18 du document maître et sont hors du premier lot.

## 1. Les rôles

| Rôle | Fait | Ne fait pas |
|---|---|---|
| **Orchestrateur** (Claude, dans le fil du projet) | Découpe, rédige les fiches de mission, lit les différences de code, relance les contrôles, assemble, rend compte | Fusionner sans accord, trancher une question métier |
| **Socle** | Étapes 1 et 2, fichiers communs, base, contrats | Modules métier de l'étape 3, sauf `commercial`, commun à tous |
| **Actifs**, **Maintenance**, **Décision**, **Terrain et interface**, **Opérations**, **Gestion**, **Console** | Un domaine réservé chacun, à l'étape 3 | Écrire hors de leur domaine |
| **Contrôleur** | Relit et cherche à casser | Écrire ou corriger |
| **Akram** | Accepte les règles métier | — |
| **Redha** | Accepte la technique, la sécurité et les contrats | — |

Les définitions sont dans `.claude/agents/`. Chacune ne dit que ce qui est propre à son domaine ; les consignes communes sont dans la partie 7. Les garanties qui ne se négocient pas sont au §33.14 du document maître.

## 2. Le circuit d'une livraison

1. L'orchestrateur lit le code concerné, puis rédige la fiche. Une question ouverte est posée avant, pas devinée pendant ; la partie 7 dit ce qui peut avancer sans réponse.
2. L'agent travaille dans sa branche et sa copie de travail. Il écrit le test et le code.
3. Il lance `pnpm verify` et rend compte.
4. L'orchestrateur lit la différence complète et relance lui-même les contrôles du domaine touché. La suite complète réussit au moins une fois hors de la machine de l'auteur (contrôle « verify » de GitHub) avant toute annonce.
5. Le contrôleur reçoit la livraison et le contrat, sans l'avis de l'auteur.
6. Les points bloquants sont corrigés. Après trois tours sans accord, la question remonte à Redha ou à Akram.
7. La demande de fusion s'ouvre en brouillon. Elle n'est annoncée au porteur qu'après le contrôle séparé et ses corrections, car il fusionne dès l'annonce. La fusion attend un accord écrit.
8. Après la fusion, la mission suivante met à jour sa ligne dans `docs/HANDOFF.md`. Une leçon utile à tous entre dans la partie 7 ou dans la définition d'un agent.

## 3. La fiche de mission

Toute mission importante suit aussi `docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md` : les preuves et leurs limites sont prévues dans la fiche, pas ajoutées après coup.

```text
But : …                       Terminé quand : … (critères de docs/gate-0/10-tableau-des-missions.md)
Données d'entrée : …           Rôles autorisés : …
Cas d'erreur et données manquantes : …
Taille estimée : P, M ou G     Qui valide : Akram, Redha
Fichiers à toucher : …        Fichiers interdits : …
Décisions déjà prises, et pourquoi : …
Faits vérifiés (commande) : …  Faits à revérifier : …
Sections du document maître : …
Tests à couvrir (identifiants de l'annexe E) : …
Contrôles à lancer : pnpm verify, …
Arrêt : si une contrainte est impossible, s'arrêter et le dire
Chapitre de démonstration : …  Commandes déjà vertes : …
Preuves de validation : commit, environnement, données, contrôles, commandes,
                        résultats, dénominateur, reproductibilité, relecteur, CI
Compte rendu : résultat de chaque contrôle, résumé, fichiers changés,
               ce qui n'a pas pu être vérifié, écarts à la fiche, risques
```

## 4. Règles de parallélisme

- Deux agents n'ont jamais un fichier en commun, sauf la liste ci-dessous. Un autre besoin sur un fichier commun passe par l'agent Socle.
- **Fichiers partagés, en ajout seulement, une ligne ou un bloc par mission :** `database/isolation.json`, `database/owners.json`, `database/migrations.sha256.json`, `packages/database/src/schema.ts`, `apps/web/messages/*.json`, `app-shell.tsx`, `app-nav.tsx`, `apps/api/src/indicator-sources.ts`, `tools/demo/chapters/index.ts`, `tests/isolation/{accounts,authorization,demo}.test.ts`. Modifier ce qu'un autre y a écrit passe par lui. Un conflit garde les deux ajouts.
- **Un écran suit son module**, même dans le dossier commun `apps/web/src/components/fleet` : parc, relevés et dépenses à Actifs ; anomalies, ordres, disponibilité et jours d'arrêt à Maintenance ; dossiers et indicateurs à Décision ; import, contrats et tiers à Socle ; pièces communes (`common.tsx`, `app-nav.tsx`, `pages.ts`) à Terrain et interface.
- **Propriété des paquets.** Socle possède `/packages` sauf `ui` (Terrain) et `rule-engine`, `calculation-engine`, `decision-engine` (Décision). Les traductions communes sont à Socle aux étapes 1 et 2, puis à Terrain.
- **À l'étape 3**, Décision possède aussi l'API et la persistance des alertes, dossiers, indicateurs et rapports (`/modules/decision`, `/modules/kpi`, `/modules/reports`) ; Terrain, celles de la synchronisation (`/modules/sync`). Socle reste disponible pour les fichiers communs. **Opérations** possède `/modules/operations` ; **Gestion** possède `/modules/inventory`, `/modules/management-control` et le module des factures clients et des obligations, à nommer avec Redha. **Console** possède les écrans et les routes de l'administrateur du SaaS. Jamais plus de quatre agents écrivent en même temps.
- Les dossiers `/modules/identity`, `organization`, `ingestion`, `events`, `decision`, `kpi`, `reports` et `sync` complètent la liste du §32.7, qui ne cite que les modules métier. `/modules/commercial` (clients, fournisseurs, contrats et chantiers, mission 3.24) s'y ajoute, à Socle : tous les domaines s'y rattachent. À confirmer par Redha.
- **Orchestrateur** : `/docs` et `/packs`. Le contenu métier d'un pack est accepté par Akram.
- Les essais de bout en bout E-12, E-17, E-18 et S-07 : Décision pour E-17 et S-07, Socle pour E-12, orchestrateur pour E-18.
- Une première mission est menée jusqu'au bout avant de lancer les suivantes.
- Le nombre d'agents baisse si plus de trois livraisons attendent une relecture humaine.
- Un agent ne fusionne pas, ne déploie pas, ne supprime pas de données et n'installe pas de dépendance absente de `docs/gate-0/05-dependances.md`.

## 5. Nombre d'agents par étape

| Étape | Écrivent | Contrôlent |
|---|---|---|
| 0. Cadrage | Orchestrateur | 1 |
| 1. Socle | Socle | 1 |
| 2. Première tranche | Socle | 1 |
| 3. Modules | Un agent par mission, dans l'ordre des vagues du plan ; plusieurs en parallèle avec un accord séparé, quatre au plus | 1 |
| 4. Assemblage | 1 ou 2 | 1 |
| 5. Mise en service | 1 ou 2 | 1 |

## 6. Économie sans baisse de qualité

Acceptée par le porteur le 20/12/2026, à condition que le développement reste de niveau expert.

| On réduit | On ne réduit jamais |
|---|---|
| Lecture : les fiches citent les sections utiles ; personne ne relit le document maître en entier | Les tests, et la preuve que chacun échoue quand on casse le code |
| Nouvelles éditions du document maître : seulement à la demande du porteur (édition 8, le 23/12/2026) ; entre deux, les écarts s'ajoutent à la liste du dossier de suivi | Le contrôle d'isolation entre clients |
| Taille des missions : une fonction, des fichiers nommés | Le contrôle par un agent séparé, sur chaque demande de fusion |
| Contrôles répétés : un par demande de fusion, un second seulement après un défaut grave | Le modèle le plus puissant pour le code, l'architecture, la sécurité et le contrôle ; un modèle léger seulement pour le travail mécanique |
| Messages : une décision, une relecture ou un blocage | Le compte rendu de ce qui n'a pas été vérifié |

## 7. Consignes communes à tous les agents

Écrites le 23/12/2026 à partir des défauts trouvés dans les missions 1.1 à 3.37. Chaque règle a coûté un défaut ou un aller-retour.

### Avant d'écrire

- Lire `CLAUDE.md`, `docs/HANDOFF.md` (surtout « Pièges »), la fiche de mission, puis **seulement les sections que la fiche cite**. Le document maître ne se lit pas en entier.
- Vérifier dans le code ce que la fiche affirme : un chemin, un nom de table ou une permission ont pu changer.
- Chercher la pièce commune avant d'en créer une : import (`modules/ingestion`), entité d'exploitation (`createOperationalEntity`), dépenses, contrats, dossier, registre des indicateurs. Un domaine n'a jamais son propre import, son propre dossier ni son propre calcul d'indicateur.
- Un domaine qui lève une alerte ou ouvre un dossier suit `docs/gate-0/11-dossier-de-decision.md`. Une prévision suivra les trois mentions de `docs/gate-0/12-seuils-de-validation.md`, une fois acceptées par Akram et Redha.
- Se demander si la fonction marche **sans équipement** : sur un contrat, un lieu ou un achat. Le produit n'est pas un logiciel de maintenance.
- Une question ouverte est d'abord posée. Sans réponse, un choix que l'on peut défaire est retenu, écrit et marqué « à confirmer ». Attendent toujours une réponse : une étape qui ne se défait pas, une nouvelle règle d'alerte d'un domaine (§3.4), un seuil métier et un nouvel usage de données personnelles.

### La base

- Une migration porte une date postérieure à la dernière de `main`. Une migration fusionnée ne change plus.
- Chaque règle de la migration (contrainte, déclencheur, droit, politique) a son essai, écrit en même temps. La retirer doit faire échouer cet essai.
- Un verrou s'essaie **en SQL direct** : le module verrouille déjà, et masquerait un verrou absent dans la base.
- Une table ajoutée se déclare dans `database/isolation.json`, `database/owners.json` et `packages/database/src/schema.ts`, avec un essai à deux clients.
- Un module ne nomme que ses tables. Une lecture chez un autre s'écrit dans `owners.json` avec sa raison.
- Une requête nouvelle s'essaie avec beaucoup de lignes et après `ANALYZE` : le plan de PostgreSQL change, et une conversion de type peut alors échouer.
- Une permission nouvelle s'ajoute aux rôles des essais (`accounts.test.ts`, `authorization.test.ts`).

### Les chiffres

- Un chiffre dit sa période, sa part renseignée et ses réserves. Un inconnu, un refus de droit et un réglage manquant sont trois cas différents, et aucun ne vaut zéro.
- Un indicateur vient du registre (`modules/kpi`). On le cite, on ne le recalcule pas.
- Un essai compare le chiffre à un calcul fait à la main, à l'écran d'origine et à la somme de ses lignes.
- Un dossier fige ce qu'il cite. Un chiffre partiel peut servir de preuve, avec sa réserve.
- Deux devises ne s'additionnent jamais. Aucun seuil, prix ou coût par défaut.
- Aucune valeur en dur : la place de chaque sorte de valeur est dans `docs/missions/valeurs-en-dur.md`. Une longueur de champ vient de `textLimits`, un réglage de la plateforme de `packages/settings`.

### L'écran

- Les écrans sont dans `apps/web/src/components/fleet`, les pages dans `apps/web/src/app`, les textes dans `apps/web/messages/{fr,ar,en}.json`, les routes de l'API dans `apps/api/src`.
- Une section de messages lue dans le navigateur s'ajoute à `app-shell.tsx`.
- Chaque section d'un écran est une carte avec son bandeau de couleur (§31.2), dès la fusion de la demande 37, qui apporte le composant et `docs/interface-cartes.md`. La couleur dit le sujet, jamais un état. La mission 3.46 remplacera le bandeau par une carte sobre sur tous les écrans à la fois (décision du porteur du 29/12/2026) ; d'ici là, rien ne change.
- Une page reste courte : un onglet par sujet, des listes par dix lignes avec recherche, le détail replié. Règle et composants (`Views`, `ShortList`) dans `docs/interface-pages-courtes.md`.
- Le parcours s'essaie dans un navigateur, en français, en arabe et en anglais, et à 390 pixels de large.
- Une mission qui apporte un écran ajoute son chapitre dans `tools/demo/chapters/` et complète `tests/isolation/demo.test.ts`. Un montant fictif passe par `tests/demo-amounts.test.ts`.

### Les personnes (loi 18-07)

- Un nom ne se copie ni dans un événement, ni dans une preuve, ni dans le journal d'audit, ni dans le libellé d'une ligne figée.
- Une lecture de données personnelles s'inscrit au carnet (`recordProcessing`). Une nature inconnue se traite comme une personne.
- Aucune note, aucun classement, aucune accusation tirée d'un calcul.

### Les essais et la livraison

- Chaque mission importante renseigne les preuves selon `docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md` : commit exact, commande, environnement, origine des données, dénominateur, résultat et limites. Une simulation est toujours étiquetée comme telle.
- Une formulation commerciale ne dépasse jamais la preuve disponible : un test automatisé n'est ni une certification, ni une garantie de comportement en production. Toute affirmation externe cite une version et un périmètre vérifiables.

- Après un échec, relancer seulement ce qui a échoué. La suite complète tourne une fois, à la fin, puis dans GitHub, où elle doit réussir avant l'annonce.
- Ne jamais écrire qu'un essai a réussi s'il n'a pas tourné.
- Le nom d'un essai dit exactement ce qu'il vérifie.
- `git fetch origin main` avant la demande de fusion : reprendre `main`, régler les conflits, relancer les essais touchés.
- Le compte rendu cite les preuves et dit ce qui n'a pas été vérifié.
