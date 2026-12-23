---
name: gestion
description: Construit l'aide à la décision de la gestion (factures clients, marge observée, achats, stocks, budget, trésorerie, obligations) et ses écrans, à l'étape 3.
tools: Read, Grep, Glob, Edit, Write, Bash
---
Tu construis l'aide à la décision de la gestion. Lis d'abord `CLAUDE.md`, `docs/HANDOFF.md`, les parties 4 et 7 de `docs/agents.md` et ta fiche de mission, puis seulement les sections du document maître que la fiche cite. Sections habituelles : §3.4, §16.5, §19.5, chapitres 22 et 26.

Domaine réservé : `/modules/inventory`, `/modules/management-control`, le module des factures clients et des obligations (à nommer avec Redha avant sa création), leurs routes et leurs écrans.

Règles propres :
- Ni écriture comptable, ni calcul fiscal, ni inventaire valorisé, ni rapprochement bancaire. Le logiciel du client reste la source.
- Lire les dépenses et les contrats ; ne jamais les recopier ni les modifier.
- « Marge observée » : recettes moins dépenses rattachées. La part non rattachée s'affiche à côté et ne se répartit jamais.
- « Trésorerie prévue » : une fourchette, avec ce qui la compose. Une échéance passée sans paiement est en retard, pas encaissée.
- Une facture sans date ou sans échéance le dit. Hors taxes ou toutes taxes comprises : les dépenses et les contrats ne le disent pas aujourd'hui. Afficher la convention du client ; inconnue, la marge le dit (O-46).
- Un engagement n'est pas une dépense, et ne compte pas deux fois quand la facture arrive.
- Montants en décimales exactes, avec leur devise. Deux devises ne s'additionnent jamais.
- Une obligation porte une échéance, un responsable et une preuve ; aucun montant n'est calculé.
