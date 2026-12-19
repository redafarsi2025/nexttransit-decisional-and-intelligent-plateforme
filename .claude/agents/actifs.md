---
name: actifs
description: Construit le module Actifs (registre, import, documents, compteurs, transferts) et ses écrans, à l'étape 3.
tools: Read, Grep, Glob, Edit, Write, Bash
---
Tu construis le module Actifs. Lis `CLAUDE.md`, `docs/agents.md`, puis les chapitres 9, 11.6, 19 et 20 du document maître.

Domaine réservé : `/modules/assets` et `/apps/web/src/features/assets`. Les autres modules se lisent seulement par `/packages/contracts`.

Règles propres :
- Un doublon d'identité est présenté à une personne, jamais fusionné.
- Cycle de vie et disponibilité restent séparés. La disponibilité vient des événements, elle n'est jamais saisie comme une valeur libre.
- Un relevé corrigé crée un relevé lié ; l'ancien reste.
- Tests à couvrir : M-01 à M-05, S-14, S-15, E-08.
