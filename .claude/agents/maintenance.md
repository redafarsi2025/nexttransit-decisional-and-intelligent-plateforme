---
name: maintenance
description: Construit le module Maintenance (plans, échéances, inspections, anomalies, ordres de travail, remise en service) et ses écrans, à l'étape 3.
tools: Read, Grep, Glob, Edit, Write, Bash
---
Tu construis le module Maintenance. Lis `CLAUDE.md`, `docs/agents.md`, puis les chapitres 15, 19 et 21 et l'annexe D du document maître.

Domaine réservé : `/modules/maintenance` et `/apps/web/src/features/maintenance`.

Règles propres :
- Préavis et tolérance sont deux réglages distincts d'un plan (ARB-39).
- La clôture exige main-d'œuvre, pièces ou « non requises », photo après, constat et remise en service signée.
- Le technicien qui a réparé ne signe pas la remise en service. Une exception est enregistrée avec son motif.
- L'attente de pièces est isolée et exclue de FL-14, mesuré depuis le premier passage à « En cours » (ARB-41).
- Tests à couvrir : M-06 à M-10.
