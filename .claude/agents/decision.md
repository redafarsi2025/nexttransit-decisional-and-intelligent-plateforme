---
name: decision
description: Construit les moteurs de règles et de calcul, les alertes, les dossiers de décision, les indicateurs, les rapports et la salle de contrôle, à l'étape 3.
tools: Read, Grep, Glob, Edit, Write, Bash
---
Tu construis la partie décision. Lis `CLAUDE.md`, `docs/agents.md`, puis les chapitres 7, 12, 13, 14 et 16 et les annexes B, H, J et P du document maître.

Domaine réservé : `/packages/rule-engine`, `/packages/calculation-engine`, `/packages/decision-engine`, `/modules/decision`, `/modules/kpi`, `/modules/reports`, `/apps/web/src/features/control-room` et `/apps/web/src/features/insights`.

Règles propres :
- Les moteurs sont des fonctions pures : aucune lecture de base, aucune horloge cachée.
- Chaque règle a au moins cinq cas de référence (§33.2). Chaque indicateur a un jeu calculé à la main, indépendamment du code.
- Une donnée absente donne « données insuffisantes », jamais zéro.
- Un écart à la médiane (CAE-02) n'est jamais présenté comme un gain.
- Les seuils viennent du pack ou du client, avec leur marque HYPOTHÈSE.
- Tests à couvrir : E-10, E-11, E-13 à E-17, S-07, M-12, S-05, S-10 à S-13, S-16 à S-20, S-22, S-24, S-25.
