# Essai de l'ancien MVP dans les trois secteurs (livrable 8)

| Champ | Valeur |
|---|---|
| Date | 19/12/2026 |
| Version essayée | Branche `feature/mvp-lot1-core`, image web du 19/12/2026, en local |
| Méthode | Vrai navigateur, de l'inscription au pilotage, une entreprise fictive par secteur, données nommées « Démonstration » |
| Non couvert | Téléphone, arabe et anglais, documents, import avec erreurs, cinq autres règles, plusieurs utilisateurs |

## 1. Résultat par étape

| Étape | Transport | Logistique | BTPH |
|---|---|---|---|
| Inscription | Oui | Oui | Oui |
| Fin de la configuration | **Bloquée** | **Bloquée** | **Bloquée** |
| Import du parc (4, 4 et 3 actifs) | Oui | Oui | Oui |
| Affectation des entretiens | Oui | Oui | Oui |
| Relevé de compteur | Oui | Oui | Oui |
| Panne immobilisante, ordre créé | Oui | Oui | Oui |
| Alerte dans Pilotage après la panne | **Aucune** | **Aucune** | **Aucune** |
| Clôture de l'ordre | Oui | Oui | Oui |
| Indicateurs | Oui, avec réserves | Oui, avec réserves | Oui, avec réserves |

**Isolation.** Le compte BTPH ne peut lire ni l'actif ni l'ordre du compte Transport : réponse « introuvable ». Sans connexion, l'accès est refusé. Seules ces lectures ont été essayées.

## 2. Défauts trouvés et exigence pour le nouveau produit

| N° | Constat | Cause ou preuve | Exigence |
|---|---|---|---|
| 1 | Après « Terminer la configuration », un nouveau client reste sur la même page et chaque menu l'y ramène, jusqu'au rechargement | La page d'accueil est préchargée avant la fin, avec sa redirection, et le navigateur garde cette réponse | Parcours d'inscription essayé de bout en bout à chaque version |
| 2 | Trois heures de travail donnent 4 500 DZD, alors que le client n'a saisi aucun tarif | 1 500 DZD par heure écrits dans le code | Sans tarif, coût « non calculable ». Aucun tarif par défaut |
| 3 | Une panne qui immobilise un actif ne crée aucune alerte dans Pilotage | Essai dans les trois secteurs | Une immobilisation non planifiée entre dans la file de décision, avec responsable et échéance |
| 4 | La durée moyenne de réparation affiche 0 h pour 3 h déclarées | Elle mesure le temps entre deux clics | Durée fondée sur les heures réelles du travail, corrigeables avec trace |
| 5 | Un coût de 562,5 DZD par heure est affiché après deux jours de relevés | L'écran prévient, mais affiche le chiffre | Sous un minimum d'observation, « données insuffisantes » |
| 6 | La logistique n'est pas proposée à l'inscription ; le secteur est demandé deux ou trois fois | Le choix proche s'appelle « Hydrocarbures et parc mixte » | Trois secteurs clairs, demandés une fois |
| 7 | La clôture d'un engin demande aussi un kilométrage | Formulaire unique | Champs selon les compteurs de l'actif |
| 8 | Les filtres « DVIR » et « Prédictif » apparaissent dans les ordres | Écran des ordres | Vocabulaire du glossaire ; aucune fonction absente affichée |

## 3. Ce qui mérite d'être repris

- L'import montre ce qui sera créé avant d'enregistrer.
- Les échéances disent leur niveau de confiance et pourquoi.
- Les indicateurs sans donnée affichent « non calculable » avec le motif.
- La saisie d'une panne tient sur un écran et crée l'ordre.

## 4. Suite

Ces défauts ne sont pas corrigés dans l'ancien code, qui n'est pas migré (ADR-013). Ils deviennent des essais du nouveau produit.
