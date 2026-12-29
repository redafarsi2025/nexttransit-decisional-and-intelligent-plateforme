# Plan de développement multi-agents (Claude, Gemini ou tout autre agent)

> **État de référence** : le dernier `main`. Relu le 27/12/2026 à `dcceca4`.  
> **En cas d'écart**, l'ordre et le contenu viennent de `docs/gate-0/PLAN_DE_DEVELOPPEMENT.md` et du dossier 10, les consignes de `docs/agents.md`. Ce fichier est leur résumé pour reprendre vite.  
> **Objectif** : Permettre à **n'importe quel agent disponible** (Claude Code, Gemini / Antigravity, etc.) de reprendre immédiatement la tâche prioritaire suivante selon le **quota disponible**, sans relire tout le dépôt ni casser les règles d'isolation.

---

## 1. Règle d'or anti-dispersion (Gel de périmètre)

Jusqu'à la mise en service d'un **premier client pilote réel** :
- **AUTORISÉ** : uniquement les tâches **P0 / P1** ci-dessous (sécurité pré-prod, validation métier, chemin critique pilote).
- **PAS SANS UN ACCORD SÉPARÉ DU PORTEUR** : `3.26`, `3.27`, `3.28`, `3.29 p.2`, `3.30` à `3.34`, `3.41`, `3.42`. La carte (`3.40`, `3.44`, `3.39`) a son accord depuis le 28/12/2026, avec des positions fictives seulement. Le MVP complet reste l'objectif : ces missions ne bloquent pas le pilote et peuvent avancer à côté, si le porteur le décide.
- **Accord écrit du porteur obligatoire** pour fusionner dans `main`, déployer, supprimer des données ou ajouter une dépendance absente de `docs/gate-0/05-dependances.md`.

---

## 2. Protocole de reprise à chaud (économiser le quota)

À chaque ouverture de session, **ne lire que** :
1. [CLAUDE.md](../CLAUDE.md) (40 lignes — règles absolues).
2. [docs/HANDOFF.md](HANDOFF.md) (surtout la section *Pièges*).
3. **Ce fichier** (`docs/PLAN_MULTI_AGENTS.md`), pour choisir la première tâche `À faire` compatible avec le quota disponible.
4. La **fiche de mission** de la tâche (`docs/missions/<id>.md`) si elle existe — **jamais** tout le document de référence maître.

Commandes de démarrage :
```powershell
git checkout main
git pull --ff-only origin main
git branch -r                      # la mission est-elle déjà commencée ailleurs ?
git checkout -b agent/<id-tache>
```

La 3.6, déjà confiée à un fil du projet, a été commencée une seconde fois sur une autre branche le 25/12/2026. Regarder aussi les demandes de fusion ouvertes, puis pousser sa branche dès le premier commit.

---

## 3. Choix du modèle selon le quota disponible

| Niveau | Quota / Modèle adapté | Tâches autorisées | Interdit |
|---|---|---|---|
| **L — Léger** | Flash / Flash-Lite / Haiku | Mise en forme, résumés, traductions à relire, mise à jour de l'état dans les documents | Tout code, toute règle, le contrôle |
| **M — Standard** | Gemini Medium / Sonnet | Préparer une fiche de mission, relever l'état des branches, rassembler les questions pour Akram et Redha | Écrire du code, fusionner, contourner un contrôle `verify` |
| **H — Expert** | Gemini Pro / Opus | **Tout le code**, écrans et essais compris : migrations SQL + déclencheurs, RLS / isolation, correctifs sécurité (`nt_auth`, `trustProxy`), moteurs de règles (`3.12`), hors ligne (`3.8`), **contrôle indépendant** | Être à la fois auteur et contrôleur de la même PR |

Le code reste sur le modèle le plus puissant : c'est la règle du projet (`docs/agents.md`, partie 6). Dans les tableaux ci-dessous, un niveau **M** dit la taille et la difficulté, pas le droit d'écrire du code avec un modèle moyen.

> **Le contrôle séparé est obligatoire avant d'annoncer une demande de fusion**, même petite. La demande 47 (S-01) n'en porte aucune trace : son défaut n'a été vu que le 27/12/2026.

> **Règle de séparation** : si un agent **Claude** écrit la PR, un agent **Gemini** (ou une seconde session fraîche) peut faire le **Contrôle** — et inversement. C'est la façon la plus efficace de rentabiliser les quotas croisés.

---

## 4. File d'exécution priorisée

### Déjà livré sur `main` (ne pas refaire)
- Étapes 0, 1 et 2 complètes.
- Étape 3 fusionnées : `3.1`, `3.2`, `3.3`, **`3.5` (PR #44)**, **`3.13` (PR #46)**, `3.20` (calcul seul), `3.23 p.1`, `3.24`, `3.25`, `3.35`, `3.37`, `valeurs-en-dur` (PR #45).

### Lot 0 — Hygiène & baseline (immédiat, sans bloquer le pilote)

| ID | Tâche | Statut | Niveau | Fichiers / Cible | Critère de terminé |
|---|---|---|---|---|---|
| **H-01** | Mettre à jour la ligne 5 de [README.md](../README.md) (état réel au lieu de « étape 1 ») | `Fait` | **L** | `README.md` | Fait, dans la demande 47 |
| **H-02** | Relancer `pnpm verify` complet sous Docker et rafraîchir les preuves locales | `Fait` par GitHub à chaque demande de fusion (47 le 25/12/2026, 48 le 27/12/2026) | **L** | Exécution `pnpm verify` | Résumé 100 % vert archivé (hors 21/12/2026) |
| **H-03** | Protéger la branche `main` sur GitHub (exiger le check `verify`) | `À faire` *(humain)* | — | Paramètres GitHub (Pro) | Fusion impossible sans `verify` vert |

### Lot 1 — Sécurité pré-production réaliste (avant toute donnée réelle)

| ID | Tâche | Statut | Niveau | Dépendance | Critère de terminé |
|---|---|---|---|---|---|
| **S-01** | Sécuriser `trustProxy` derrière le relais `/api` (empêcher le spoofing `X-Forwarded-For` + tests quotas) | `Fusionné` *(PR #47)* | **H** | — | Test d'isolation prouvant 2 IP distinctes derrière le relais et refus de spoofing direct |
| **S-02** | Retirer la connexion `nt_auth` complète du worker (rôle restreint dédié à la seule émission de jetons e-mail) | `À faire` | **H** | Accord Redha | Le worker ne lit plus les empreintes de mots de passe ; tests `accounts.test.ts` et `jobs.test.ts` verts |
| **S-03** | Stratégie de sauvegarde chiffrée quotidienne + script de restauration chronométrée (objectif du dossier 13 : 15 min de données perdues, 4 h de reprise ; **24 h / 24 h** pour le pilote est PROPOSÉ, à trancher par Redha) | `À faire` | **M/H** | Choix hébergeur DZ | Restauration testée sur base neuve, durée et intégrité notées |
| **S-01b** | Finir la S-01 : le réglage ne protège que derrière un relais qui écrit lui-même l'adresse | `Essais et règle écrits`, reste le serveur réel | **H** | Hébergement (O-04) | Deux adresses comptées à part et adresse inventée arrêtée, sur le serveur réel (`docs/gate-0/13-avant-donnees-reelles.md`) |

### Lot 2 — Chemin critique fonctionnel (ordre optimal pour le Pilote)

Même contenu que la version pilote en vigueur (`docs/gate-0/09-version-pilote.md`). Le stockage et l'antivirus (O-44) sont choisis depuis le 27/12/2026. Chaque mission suit sa fiche et le circuit de `docs/agents.md`, partie 2.

| Ordre | Mission | Statut | Niveau | Dépend de | Note stratégique |
|---|---|---|---|---|---|
| **1** | **3.6** — Inspections mesurées | `Fusionnée` *(demande 48)* | **M** | `3.3` ✅ | Débloque `3.10`, `3.12`, `3.8` |
| **2** | **3.4** — Gasoil sans boîtier | `Fusionnée` *(demande 51)* | **M** | `3.2` ✅ | **ROI immédiat** en Algérie (litres expliqués, plein > réservoir) |
| **3** | **3.36** — Pièces jointes & photos | `Fusionnée` *(demande 57)* | **H** | — | Bloque les photos d'OT et fichiers de `3.7` |
| **4** | **3.7** — Documents, transferts, affectations | `Fusionnée` *(demande 52, sans fichiers)* | **H** | `3.36` *(dates livrables sans fichiers si retard)* | Échéances assurance, vignette, contrôle technique |
| **5** | **3.12** — Six règles CAE & indicateurs | `Fusionnée` *(demande 60)* | **H** | `3.2` à `3.7`, `3.25` ✅ | Verrou décisionnel du premier lot |
| **6** | **3.8** — Saisie terrain hors ligne & code QR | `Fusionnée` *(demande 62)* | **H** | Contrats `2.3`–`3.6` | **Existentielle** : parcours ≤ 30 s, 9 tests offline obligatoires |
| **7** | **3.29 p.1** — Accueil par rôle | `Fusionnée` *(demande 64)* | **M** | `3.1`, `3.5`, `3.12`, `3.25`, `3.35`, `3.37` | ≤ 8 cartes, arbitrages en premier |
| **8** | **3.40**, puis **3.44 p.1** — Carte, positions GPS par Flespi | `3.40 fusionnée` ; `3.44 p.1` : demande 69 | **H** | `3.7`, `3.25` ✅ ; fond de carte, compte Flespi | Priorité du porteur (28/12/2026) ; hors critères du pilote |
| **8 bis** | **3.46**, **3.47**, **3.48**, **3.49** — Écrans autour des décisions | `À faire` | **H** | `3.29 p.1`, `3.35`, `3.13`, `3.25` ✅ | Accepté le 29/12/2026 ; entre les deux parties de la `3.44`, avant la `3.39` et la `3.45` |
| **8 ter** | **3.44 p.2**, puis **3.39** — Traccar, distances par la route | `À faire` | **H** | `3.44 p.1` ; accord de Redha pour la `3.39` | Suite de la carte ; hors critères du pilote |
| **9** | **3.45** — Rôles réglés par le client, invitations | `À faire` | **H** | `3.35` ✅ | Obligatoire avant le premier client réel ; passe devant la carte si une entreprise se présente, avec l'accord du porteur |
| **9 bis** | **3.50**, **3.51** — Fiche complète ; actions, résultats, recherche | `À faire` | **H** | `3.46` à `3.49` | Avant la `3.10` |
| **10** | **3.10** — Pneus et chenilles (+ écran `3.20`) | `À faire` | **H** | `3.6`, calcul `3.20` ✅ | Uniquement si pilote **Transport & Logistique** |

### Lot 3 — Actions humaines parallèles (non-code, bloquantes)

- **B-01 (Akram & Redha)** : Valider les choix « à confirmer » des missions déjà fusionnées (`3.1`, `3.2`, `3.3`, `3.5`, `3.13`, `3.20`, `3.23 p.1`, `3.25`, `3.35`).
- **B-02 (Redha)** : Trancher **O-44** (SeaweedFS + antivirus ClamAV ou équivalent).
- **B-03 (Porteur)** : Qualifier **10 prospects** (40–150 équipements, transport/BTPH) + définir le **ticket annuel minimum rentable** en DZD + récupérer 1 fichier Excel anonymisé (sans données personnelles) pour prouver le ROI avant fin de la `3.12`.
- **B-04 (Porteur + juriste)** : Lancer **DPD + contrat sous-traitance + hébergeur local DZ + dossier ANPDP** dès maintenant (`docs/gate-0/13-avant-donnees-reelles.md`).
- **B-05 (Akram)** : Relecture native **arabe (RTL)** et **anglais** de toutes les clés i18n (`O-35`).

### Lot 4 — Pendant le pilote / avant le 2e client (ne pas démarrer avant)

- `3.43` (budget prévisionnel d'entretien, plus tôt seulement si le porteur le demande), `3.9` (garantie pièces), `3.11` (récidive panne), `3.21` (appoints), `3.22`, `3.23 p.2`, `3.38`.
- **Pentest indépendant**, **`3.18` (Console plateforme)**, **`3.19` (Exports PDF/Excel)**, verrou `S-08`.

---

## 5. Découpage en petites sessions (anti-épuisement de quota)

Pour les missions de taille **M** ou **G**, découper systématiquement en **3 sessions courtes** (poussées sur la même branche `agent/<id>`) :
1. **Session A (Fiche + Base + Contrats)** : fiche dans `docs/missions/`, migration SQL, `isolation.json`, `owners.json`, `migrations.sha256.json`, `packages/contracts/`.
2. **Session B (Module + API + Tests isolation)** : code `modules/<nom>/`, contrôleur `apps/api/`, tests `tests/isolation/`.
3. **Session C (UI + i18n + Démo + Vérif)** : composants `apps/web/`, clés FR/AR/EN en parité, chapitre `tools/demo/`, `pnpm verify`.

---

## 6. Prompt universel de passation (à copier-coller dans Claude ou Gemini)

```text
Tu reprends le projet NextTransit (`e:\nexttransit-decisional`, branche `main`).
Réponds toujours en français.

1. Lis uniquement : CLAUDE.md, docs/HANDOFF.md (section Pièges) et docs/PLAN_MULTI_AGENTS.md.
   Ne lis pas le document maître en entier.
2. Tâche assignée : <ID, ex: H-01 ou 3.6 Session A>.
3. Travaille sur une nouvelle branche `agent/<id>` partie de `origin/main` à jour.
4. Respecte strictement :
   - Zéro valeur en dur, zéro texte visible en dur (clés FR/AR/EN en parité).
   - Isolation multi-tenant RLS forcée, contexte posé par `withTenant`.
   - Aucune fusion dans `main`, aucune suppression ni nouvelle dépendance sans accord écrit.
   - Si une règle métier est floue : arrête-toi et pose la question.
5. À la fin : lance les contrôles possibles (`build`, `typecheck`, `lint`, `verify` si Docker tourne)
   et rédige un compte rendu honnête :
   - fichiers modifiés,
   - contrôles réellement lancés (et leurs résultats),
   - ce qui n'a pas pu être vérifié,
   - prochaine étape exacte pour l'agent suivant.
```

---

## 7. Prompt universel de contrôle indépendant (à donner à l'autre modèle)

```text
Tu es le CONTRÔLEUR indépendant (tu n'écris aucun code de module).
Relis la branche `<nom-de-branche>` par rapport à `origin/main` (`git diff origin/main...HEAD`).
Cherche activement à casser :
1. L'isolation entre deux clients (RLS, routes, jobs, exports, permissions).
2. Les valeurs absentes transformées en zéro ou les valeurs par défaut inventées.
3. Les valeurs ou textes en dur, et la parité FR/AR/EN.
4. Les contraintes et déclencheurs SQL (verrous, append-only, séparation des tâches).
5. Les écarts à la fiche de mission et à `docs/PLAN_MULTI_AGENTS.md`.
Rends un verdict clair : ACCEPTÉ / ACCEPTÉ AVEC RÉSERVES / REFUSÉ, avec preuves précises (fichier:ligne).
```
