# Contrat commun du dossier de décision

| Champ | Valeur |
|---|---|
| Date | 24 décembre 2026 |
| Objet | Réunir sur une page ce que tout domaine doit respecter. **Rien de nouveau n'est créé** : cette page décrit le code et les §13, §14.9 à §14.13 du document maître |
| Source | `database/migrations/socle/`, schéma `decision` ; `packages/contracts`. En cas d'écart, le code fusionné et le document maître font foi |
| Changer ce contrat | Accord de Redha ; une forme figée s'ajoute, une ancienne ne se réécrit pas |

**Une seule règle** : un domaine apporte ses faits. Il n'a jamais ses propres tables d'alertes, de décisions, d'actions ou de résultats.

## 1. Les dix éléments

Les lignes marquées ◇ viennent de la mission 3.35 (demande 42, fusionnée le 24/12/2026), celles marquées ◆ de la 3.13.

| Élément | Ce qu'il contient | Où il vit (`decision.*`) | Règle |
|---|---|---|---|
| **1. Fait** | Ce qui s'est produit, avec sa date et sa source | L'enregistrement du domaine ; `rule_exception` quand une règle le constate | Une donnée absente n'est pas un fait, et ne vaut pas zéro |
| **2. Preuves** | Anomalie, arrêt, contrat, indicateur, alerte ou déclaration | `case_item`, avec une copie figée | Une correction ajoute une preuve, elle ne remplace pas l'ancienne |
| **3. Qualité des données** | Fiabilité basse ou moyenne ; part renseignée et réserves de chaque indicateur cité | `control_case.reliability` ; relevé de l'indicateur | « Haute » n'existe pas sans boîtier. Basse : inspecter ou s'abstenir seulement |
| **4. Signal** | Règle, version, valeurs, gravité, délai, responsable | `alert`, `alert_event` | Un signal n'est pas une faute. Le verdict (vrai, faux, inconnu) se dit à la fermeture |
| **5. Contexte** | Un équipement, un lieu **ou** un contrat, avec son origine | `control_case` : `asset_id`, `org_node_id`, `contract_id`, `origin_defect_id`, `origin_alert_id` | Aucun équipement obligatoire |
| **6. Options** | Au moins deux quand elles existent, dont « ne rien faire » ; causes possibles à part | `decision_option` ; `case_hypothesis` | Une cause est une hypothèse, jamais une preuve |
| **7. Évaluation** | Coût ligne par ligne ◆, délai, conséquences et risques de chaque option ; solidité motivée ◇ | `decision_option` ; `control_case.strength` ◇ | Un coût inconnu s'affiche « non estimé » ; le risque de panne s'affiche « non chiffré » ◆. La solidité ne dépasse pas la fiabilité |
| **8. Autorisation** | Qui décide, son motif, son plafond ◇ | `decision` ; `approval_policy` ◇ | Qui a préparé ne décide pas, sauf motif écrit et visible. Les plafonds du jour d'ouverture valent pour le dossier |
| **9. Action** ◇ | Une personne, une date, une preuve d'exécution | `action`, `action_event` | « Action faite » n'est pas « résultat confirmé » |
| **10. Résultat** ◇ | Situation de départ, effet attendu, effet constaté : confirmé, non confirmé ou non mesurable ; coût réel ◆ ; leçon | `decision` ; `outcome` | Pas avant la date dite. Un résultat ne se réécrit pas |

Au moment de décider, les éléments 2 à 7 sont copiés dans une forme versionnée (`case_inputs/4`, puis `/5` ◇, qui ajoute les plafonds, puis `/6` ◆, qui ajoute les lignes de coût) avec leur empreinte. Le décideur et son motif sont dans la ligne `decision`, en ajout seul. La décision ne se rouvre pas : un autre choix est un autre dossier.

## 2. Deux domaines, une même structure

Exemples fictifs. Le premier existe depuis la 3.23 (demande 41, fusionnée) ; le second viendra avec la 3.31.

| Élément | Consommation de gasoil | Rupture de stock |
|---|---|---|
| Fait | Un plein daté pendant un arrêt déclaré | Douze filtres comptés, quatre sortis par semaine |
| Preuves | La dépense et l'arrêt | Les sorties du magasin et la dernière commande |
| Qualité | Moyenne si une autre personne a vérifié et confirmé l'alerte ; basse sinon | Basse si l'inventaire n'a pas été compté |
| Signal | « À l'arrêt, mais utilisé » | « Rupture probable », avec une fourchette |
| Contexte | Un équipement | Un magasin, donc un lieu |
| Options | Vérifier, corriger la saisie, ne rien faire | Commander, transférer, ne rien faire |
| Évaluation | Coût non estimé, une heure de vérification | Prix du fournisseur, coût d'un arrêt faute de pièce |
| Autorisation | Responsable de parc | Direction, au-dessus du plafond |
| Action | Relire le bon, avant jeudi | Commander, avant lundi |
| Résultat | Saisie corrigée : confirmé | Aucun arrêt faute de pièce : confirmé |

## 3. Ce qu'un nouveau domaine apporte

- [ ] Ses constats, rendus au moteur commun par une lecture `find…` de son module.
- [ ] Son lien d'origine, facultatif : une colonne et sa clé étrangère dans `control_case` et `case_item`, posées avec l'agent Décision.
- [ ] **Ce qui confirme ses enregistrements**, fixé par Akram. Sans confirmation, la fiabilité reste basse.
- [ ] Le bouton « Décider », qui préremplit et n'autorise rien.
- [ ] Ce qui prouve une action dans ce domaine.
- [ ] Un essai du parcours entier **sans équipement**, un essai entre deux clients, et ses textes en trois langues.

Le contrôleur refuse une livraison qui crée une seconde table d'alertes, de décisions ou de résultats.

## 4. Ce qui manque encore

| Manque | Où il est traité |
|---|---|
| Un fichier comme preuve (facture, photo) | 3.36 |
| Le risque d'une option s'écrit en mots, dans ses conséquences. Aucun champ séparé, aucun score | Choix gardé en 3.13 : une probabilité sans données serait inventée. L'écran dit seulement qu'une panne reste possible |
| La fraîcheur d'une donnée se lit sur chaque preuve, sans mention commune à tout le dossier | À proposer à Redha avec la 3.12 |
| Apprendre des résultats | 3.38 |
