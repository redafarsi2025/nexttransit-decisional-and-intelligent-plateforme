# Système d'agents de développement

Ce document dit qui écrit quoi, qui contrôle, et comment le travail est assemblé. Il concerne la **construction** du produit. Les agents IA éventuels **dans** le produit relèvent du chapitre 18 du document maître et sont hors du premier lot.

## 1. Les rôles

| Rôle | Fait | Ne fait pas |
|---|---|---|
| **Orchestrateur** (Claude, dans le fil du projet) | Découpe, rédige les fiches de mission, lit les différences de code, relance les contrôles, assemble, rend compte | Fusionner sans accord, trancher une question métier |
| **Socle** | Étapes 1 et 2, fichiers communs, base, contrats | Modules métier de l'étape 3 |
| **Actifs**, **Maintenance**, **Décision**, **Terrain et interface**, **Opérations**, **Gestion** | Un domaine réservé chacun, à l'étape 3 | Écrire hors de leur domaine |
| **Contrôleur** | Relit et cherche à casser | Écrire ou corriger |
| **Akram** | Accepte les règles métier | — |
| **Redha** | Accepte la technique, la sécurité et les contrats | — |

Les définitions sont dans `.claude/agents/`.

## 2. Le circuit d'une livraison

1. L'orchestrateur lit le code concerné, puis rédige la fiche. Une question ouverte bloque la fiche : elle est posée avant, pas devinée pendant.
2. L'agent travaille dans sa branche et sa copie de travail. Il écrit le test et le code.
3. Il lance `pnpm verify` et rend compte.
4. L'orchestrateur lit la différence complète et relance lui-même les contrôles.
5. Le contrôleur reçoit la livraison et le contrat, sans l'avis de l'auteur.
6. Les points bloquants sont corrigés. Après trois tours sans accord, la question remonte à Redha ou à Akram.
7. Une demande de fusion est ouverte avec les preuves. La fusion attend un accord écrit.

## 3. La fiche de mission

```text
But : …                       Terminé quand : …
Fichiers à toucher : …        Fichiers interdits : …
Décisions déjà prises, et pourquoi : …
Faits vérifiés (commande) : …  Faits à revérifier : …
Sections du document maître : …
Tests à couvrir (identifiants de l'annexe E) : …
Contrôles à lancer : pnpm verify, …
Arrêt : si une contrainte est impossible, s'arrêter et le dire
Compte rendu : résultat de chaque contrôle, résumé, fichiers changés,
               ce qui n'a pas pu être vérifié, écarts à la fiche, risques
```

## 4. Règles de parallélisme

- Deux agents n'ont jamais un fichier en commun. Un besoin sur un fichier commun passe par l'agent Socle.
- **Propriété des paquets.** Socle possède `/packages` sauf `ui` (Terrain) et `rule-engine`, `calculation-engine`, `decision-engine` (Décision). Les traductions communes sont à Socle aux étapes 1 et 2, puis à Terrain.
- **À l'étape 3**, Décision possède aussi l'API et la persistance des alertes, dossiers, indicateurs et rapports (`/modules/decision`, `/modules/kpi`, `/modules/reports`) ; Terrain, celles de la synchronisation (`/modules/sync`). Socle reste disponible pour les fichiers communs. **Opérations** possède `/modules/operations` ; **Gestion** possède `/modules/inventory`, `/modules/management-control` et le module des factures clients et des obligations, à nommer avec Redha. Jamais plus de quatre agents écrivent en même temps.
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
| 3. Modules | Actifs et Maintenance, puis Décision et Terrain (accord séparé) | 1 |
| 4. Assemblage | 1 ou 2 | 1 |
| 5. Mise en service | 1 ou 2 | 1 |

## 6. Économie sans baisse de qualité

Acceptée par le porteur le 20/12/2026, à condition que le développement reste de niveau expert.

| On réduit | On ne réduit jamais |
|---|---|
| Lecture : les fiches citent les sections utiles ; personne ne relit le document maître en entier | Les tests, et la preuve que chacun échoue quand on casse le code |
| Nouvelles éditions du document maître : les écarts s'ajoutent à la liste du dossier de suivi | Le contrôle d'isolation entre clients |
| Taille des missions : une fonction, des fichiers nommés | Le contrôle par un agent séparé, sur chaque demande de fusion |
| Contrôles répétés : un par demande de fusion, un second seulement après un défaut grave | Le modèle le plus puissant pour le code, l'architecture, la sécurité et le contrôle ; un modèle léger seulement pour le travail mécanique |
| Messages : une décision, une relecture ou un blocage | Le compte rendu de ce qui n'a pas été vérifié |
