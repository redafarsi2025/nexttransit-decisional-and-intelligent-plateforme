# Seuils pour juger les alertes et les prévisions

| Champ | Valeur |
|---|---|
| Date | 24 décembre 2026 |
| État | **PROPOSÉ. Tous les chiffres sont des HYPOTHÈSES, à fixer par Akram** (métier), avec Redha pour les calculs. Rien ne se code avant leur accord dans la fiche de la mission |
| Référence | §13.6, §14.12, §17.10, annexe P du document maître. Déjà en vigueur comme hypothèses : SD-10 (50 %), SD-32 (5 %), SD-43 (4 mesures, 90 %) |
| Ensuite | Une fois fixés, ces seuils rejoignent l'annexe P à la prochaine édition demandée par le porteur |

Une fourchette ne prouve pas qu'un calcul est fiable. Il faut comparer ce qui était annoncé à ce qui est arrivé, assez souvent, **avant** de le dire.

## 1. Trois mentions à l'écran

| Mention | Quand | Ce qu'on a le droit de dire |
|---|---|---|
| **Données insuffisantes** | Moins de mesures ou de cas que le minimum | Ce qui manque. Aucun chiffre |
| **Estimation, pas encore vérifiée** | Le calcul marche, les cas à comparer manquent | La fourchette et ses mesures. Aucune promesse, ni à l'écran, ni en vente |
| **Estimation vérifiée** | Minimum de cas et seuil atteints | Le taux, toujours avec son nombre de cas |

Un total de dépenses ou de jours d'arrêt est un **résultat calculé** : il n'a pas besoin de ces mentions, mais dit sa part renseignée. Une prévision n'est jamais présentée comme une certitude, même vérifiée.

## 2. Les seuils proposés

| Ce qu'on juge | Mission | Mesure | Cas au minimum | « Vérifiée » | En revue |
|---|---|---|---|---|---|
| **Une règle d'alerte** | 3.12, 3.22, 3.23, jugées en 3.38 | Alertes confirmées ÷ (confirmées + non confirmées) | 30 alertes fermées avec un verdict | 70 % ou plus | Sous 50 % sur un trimestre (SD-10) |
| **Pannes manquées** | 3.38 | Pannes d'un système suivi, sans alerte ouverte ni levée dans les 30 jours d'avant | 30 pannes mesurables | 30 % ou moins | Plus de 50 % |
| **Usure des pneus, plaquettes, batterie** | 3.10, 3.20 | Pièces dont la limite est atteinte dans la période annoncée | 30 pièces différentes | 80 % ou plus | Sous 80 % |
| **Dérive du gasoil, appoints anormaux** | 3.4, 3.21 | Comme une règle d'alerte ; en observation jusque-là | 30 écarts vérifiés | 70 % ou plus | Sous 50 % |
| **Rupture de stock** | 3.31 | Ruptures annoncées et arrivées ÷ annonces dont l'issue est connue | 30 annonces | 70 % ou plus | Sous 50 % |
| **Trésorerie à 4 semaines** | 3.33 | Semaines dont le solde des mouvements réels tombe dans la fourchette | 12 semaines closes | 10 sur 12 | 8 sur 12 ou moins, ou plus de 5 % d'écart dans le même sens trois mois de suite (SD-32) |
| **Distance par la route** | 3.39 | Écart avec un trajet connu | 20 trajets, pistes comptées à part | Écart médian de 5 % au plus, et 18 trajets sur 20 à moins de 10 % | Sinon, la distance reste saisie |
| **Coût prévu d'une décision** | 3.13, 3.35 | Écart entre coût prévu et coût réel | 10 décisions revues | Écart médian de 20 % au plus | Plus de 40 % |
| **Budget prévisionnel d'entretien** (ajouté le 28/12/2026) | 3.43 | Écart entre version retenue et dépensé, par équipement | OUVERT | OUVERT | OUVERT |

**Pourquoi 30 cas et 70 %.** Avec 21 alertes justes sur 30, le vrai taux se situe entre 52 et 83 % environ (intervalle à 95 %) : on peut dire que la règle a raison plus souvent que tort. Avec 14 sur 20, il descend jusqu'à 48 % : on ne le peut pas. Les pannes manquées suivent la même règle, à l'envers.

**Pourquoi 80 % quand la confiance annoncée est de 90 %.** Si la fourchette était vraiment juste neuf fois sur dix, en trouver moins de 24 bonnes sur 30 arriverait moins de trois fois sur cent. En dessous, c'est la méthode qu'il faut revoir, pas la chance.

## 3. Avant de calculer : les données exigées

| Prévision | Minimum proposé | Vérifié sur chaque cas |
|---|---|---|
| **Usure** | 4 mesures (SD-43), une tous les quinze jours pendant le pilote | Pneu identifié et sa position, compteur à chaque mesure, pose et dépose, erreur de l'instrument, permutation et rechapage enregistrés, limite du client |
| **Gasoil** | 10 pleins complets par équipement | Compteur à chaque plein, mention « plein complet » |
| **Stock** | 3 mois de sorties et 6 sorties de l'article | Un inventaire compté |
| **Trésorerie** | 3 mois de factures et de paiements | Charges fixes renseignées ; sinon elles sont signalées |
| **Alertes et pannes** | Verdict à chaque fermeture ; système touché sur chaque panne | Règle active et réglée pendant toute la période |

## 4. Règles communes

1. **Annoncer d'abord, juger ensuite.** La prévision est gardée avec sa date, ses données et la version du calcul. On ne la réécrit pas après coup.
2. **Une nouvelle version repart de zéro.** Les cas qui ont servi à corriger une règle ne servent pas à la juger.
3. **Battre une méthode simple** (§13.6). Pour un pneu : la durée moyenne des précédents du même modèle à la même position. Pour un stock : le seuil fixe du magasinier. Sinon la prévision n'apporte rien, et le plus simple est gardé.
4. **Assez précise pour décider.** Une période d'usure plus large que 30 % de son milieu est affichée « trop large pour décider ». Dans l'exemple de 72 800 à 82 400 km, elle est de 12 %.
5. **Les cas à part.** Pneu crevé ou retiré avant la limite, rupture évitée par une commande, panne qu'aucune règle ne pouvait voir : comptés et affichés, jamais rangés en succès ni en échec.
6. **Les issues inconnues se montrent.** Au-delà d'une alerte sur cinq sans verdict, aucun taux n'est dit vérifié.
7. **Par client et par règle.** Aucune donnée d'un client ne sert à juger chez un autre sans accord écrit. Les données de démonstration ne comptent jamais.
8. **Une personne décide.** Celle qui approuve un seuil n'est pas celle qui le propose. Aucun seuil ne change seul.

## 5. Ce qu'on saura à la fin du pilote

Probablement peu de taux vérifiés : 60 jours donnent rarement 30 cas par règle, et peu de pneus arrivent à leur limite. Le bilan dira le nombre de cas réunis, et la première comparaison possible : **chaque nouvelle mesure de pneu est-elle dans ce que les mesures d'avant laissaient prévoir ?** Cette relecture n'existe pas dans le calcul actuel ; la 3.38 l'ajoute, comme nouvelle fonction à relire par Redha.

## 6. À trancher par Akram

- Les cas au minimum et les seuils de la partie 2, dont ceux de la 3.43, laissés ouverts.
- Le délai de 30 jours avant une panne : le même pour tous les systèmes, ou un par système ?
- Les minimums de la partie 3, d'après ce que les ateliers notent vraiment.
