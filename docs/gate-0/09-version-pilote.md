# Version pilote, première livraison du MVP

| Champ | Valeur |
|---|---|
| Date | 24 décembre 2026 |
| Demande | Porteur, 24/12/2026 : « secteur gestion de flotte, entretien maintenance pour les engins et gestion de flotte et maintenance entretien et prédiction pour la logistique et transport », puis « on se base sur l'entretien maintenance » |
| État | PROPOSÉ. La fusion vaut accord sur le contenu. Les cibles de la partie 5 sont des HYPOTHÈSES, à fixer avec le client (O-24) |
| Référence | Document maître, §29.9, §38.5, §38.6 ; plan, étapes 3 à 5 |

Le MVP complet reste l'objectif : aide à la décision pour toute l'entreprise, 51 missions. La version pilote en est la **première livraison à un vrai client**. Elle est étroite, mais rien n'y est à moitié fini.

## 1. Pour qui

| | Volet « engins » | Volet « transport et logistique » |
|---|---|---|
| Secteur | BTPH | Transport, logistique |
| Contenu | Gestion de flotte, entretien et maintenance | Gestion de flotte, entretien et maintenance, **prédiction** |
| Compteur | Heures moteur, km si besoin | Kilomètres, heures si besoin |
| Prêt après | Vague 3, missions 3.46 à 3.49, mission 3.45 et étape 5, ses travaux ajoutés le 28/12/2026 compris | Le même chemin, plus la mission 3.10 |

**Un seul produit, un seul code.** Le secteur change les réglages : classes d'équipements, compteurs, plans, vocabulaire. La prédiction ne se bloque pas pour les engins, elle n'y est simplement pas promise au départ.

**Un seul client à la fois** (§38.6). Le premier est l'entreprise qui accepte et dont les données sont disponibles. Si deux se présentent, je recommande **le transport et la logistique d'abord** : les pleins et les kilomètres y donnent plus de relevés, et ce volet essaie aussi la prédiction. Les engins suivent sans développement nouveau. Si seul un client du BTPH se présente, on commence par lui, sans attendre la 3.10.

**Taille proposée** (HYPOTHÈSE) : un client, un ou deux sites, 10 à 50 équipements, 3 à 15 utilisateurs.

## 2. Ce que le client peut faire

| Fonction | Missions | Volet |
|---|---|---|
| Importer son parc, relever les compteurs, connaître la disponibilité | 2.1, 2.2, 2.6 | Les deux |
| Importer un fichier Excel sans le convertir, puis lire ce que ses données permettent déjà de décider (ajouté le 28/12/2026, accord du porteur) | Plan, étape 5 | Les deux |
| Suivre documents à échéance, transferts et affectations | 3.7 | Les deux |
| **Planifier l'entretien** en km, en heures ou en jours, et voir ce qui est dû | 3.5 | Les deux |
| **Inspecter et mesurer**, comparer à sa propre limite | 3.6 | Les deux |
| **Signaler une panne, réparer, remettre en service** avec signature d'une autre personne, photo et système touché | 2.3, 2.4, 3.3, 3.36 | Les deux |
| Saisir sur le terrain, même sans réseau, avec le code QR de l'équipement | 3.8 | Les deux |
| Connaître le coût des arrêts, des dépenses et du gasoil | 3.1, 3.2, 3.4 | Les deux |
| Être alerté : entretien dû, panne qui revient, équipement bloqué, document qui expire, coût anormal, compteur douteux, faits qui se contredisent | 3.12, 3.23 première partie, 3.25 | Les deux |
| **Décider** : réparer, reporter, remplacer ou ne rien faire ; agir, puis comparer le résultat à ce qui était prévu | 2.5, 3.13, 3.35, 3.37 | Les deux |
| Voir en arrivant ce qu'on doit traiter ou trancher, et suivre chaque sujet du signal au résultat (écrans ajoutés le 29/12/2026, accord du porteur) | 3.29 première partie, 3.46 à 3.49 | Les deux |
| Inviter son équipe et régler les rôles, à partir de ceux proposés pour son activité | 3.45 | Les deux |
| **Prévoir l'usure des pneus** : période où chacun atteindrait la limite du client | 3.10, avec le calcul de la 3.20 | Transport et logistique |

Les fiches de contrats et de chantiers (3.24) sont déjà écrites : le client s'en sert s'il le souhaite. Elles ne sont pas un critère du pilote.

**Vingt-trois missions avant le pilote** pour le volet transport, vingt-deux pour le volet engins : la 3.45, rôles réglés par le client, s'est ajoutée le 28/12/2026, et les quatre écrans organisés autour des décisions (3.46 à 3.49) le 29/12/2026. Ce jour-là, dix-sept sont fusionnées, la 3.29 première partie comprise ; il reste les 3.46 à 3.49, la 3.45, puis la 3.10 pour le transport. S'y ajoutent, hors des missions, quatre travaux de l'étape 5 acceptés le 28/12/2026 (journaux, e-mails et événements sans perte, import Excel, rapport de préparation) ; le cinquième, le menu, est devenu la 3.46.

**Livré pendant le pilote, sans bloquer son départ** : 3.43 (budget prévisionnel d'entretien, ajouté le 28/12/2026), 3.9 (pièces et garantie), 3.20 (plaquettes et batterie), 3.11 (réparation qui n'a pas tenu), 3.21 (appoints anormaux), 3.22 et 3.23 seconde partie (autres règles), 3.38 (ce que valaient les alertes), 3.50 et 3.51 (fiche complète ; actions, résultats et recherche). Chaque livraison est annoncée au client.

**Selon le client** : 3.41, l'application du chauffeur, seulement si ses conducteurs saisissent eux-mêmes. Son compte sans e-mail et ses règles sont encore à trancher (O-36 à O-38).

## 3. Ce que le pilote ne contient pas

- Factures clients, missions et tournées, marge, achats, stocks, budget de l'entreprise et engagements (3.32), trésorerie, obligations : vagues 5 et 6, qui avancent sans attendre la fin du pilote.
- Suivi par conducteur (3.17), note ou classement de personnes.
- Positions GPS (3.44), Traccar, Flespi, capteurs : éteints pour un vrai client tant que les formalités ne sont pas faites.
- Carte des sites (3.40) et distances (3.39) : livrées avant la 3.10, à la demande du porteur du 28/12/2026. Le client peut voir la carte, mais elle n'est pas un critère du pilote. Avec la 3.44, elles retardent le volet transport. Le volet engins n'en a pas besoin, mais la 3.45, qu'il attend, vient après elles, sauf si une entreprise volontaire se présente.
- Une durée de vie restante, une probabilité de panne, ou une prédiction dite « fiable » : voir la partie 6.
- Comptabilité, impôts, paie, commandes envoyées à un fournisseur.

Un ajout demande un accord écrit du porteur, daté ici.

## 4. Ce que chacun apporte

| Le client | NextTransit |
|---|---|
| Un responsable nommé, et la personne qui mesure | Un interlocuteur, et une revue par semaine |
| La liste de son parc, avec les derniers compteurs | L'import contrôlé et les comptes |
| Ses plans d'entretien et ses limites de mesure | Aucune valeur inventée : sans réglage, l'écran le dit |
| Ses dépenses et ses entretiens des derniers mois, s'ils existent | La situation de départ, ou la mention « non mesurable » |
| Pour la prédiction : une profondeur de pneu tous les quinze jours, au même endroit, avec le compteur | Le modèle de saisie dès l'accord, avant même la mise en service |
| La signature du contrat de sous-traitance des données | La liste de `13-avant-donnees-reelles.md`, cochée avec ses preuves |

## 5. Comment on dira que le pilote est réussi

Mesures du §38.6 et critères du §38.5. Les cibles sont **proposées** ; le client et le porteur les signent avant le premier jour.

| Mesure à 60 jours | Cible proposée | Origine |
|---|---|---|
| **Aucune saisie perdue, aucun doublon créé, aucune donnée vue par un autre client** | Zéro, obligatoire | §38.5 |
| **Au moins un parcours complet**, de l'anomalie au résultat, sans boîtier | Un par site, obligatoire | §38.5 |
| **Une règle validée a mené à un dossier, une décision, une action et un résultat observé** | Une fois, obligatoire | §38.5 |
| **Les indicateurs montrés égalent la somme de leurs lignes** | Tous, obligatoire | §38.5 |
| **Une mesure de valeur signée**, ou dite non mesurable par écrit | Une, obligatoire | §38.5 |
| Équipements complets et vérifiés dans le registre | 95 % | §38.6 |
| Équipements avec un relevé de moins de 7 jours | 90 % | SD-01 |
| Entretiens faits à temps, sur les 30 derniers jours | 80 % | SD-19 |
| Ordres clos avec toutes leurs preuves | 90 % | §38.6 |
| Montant des dépenses rattaché à un équipement, un contrat ou un chantier | 80 % | §38.6 |
| Décisions prises dans un dossier, avec action, responsable et date | 5, dont une déjà revue | §38.5 |
| Rôles invités qui s'en servent chaque semaine | Tous | §38.7 |

- **Réussi** : les cinq lignes obligatoires, et au moins cinq des sept autres (proposition).
- Les autres critères du §38.5 (hors ligne, salle de contrôle, export, restauration, §29.9) sont vérifiés avant le départ, par l'étape 4 et le dossier 13.
- Le temps d'arrêt non prévu, les retards d'entretien et le délai de décision se comparent à la situation de départ, sans cible : 60 jours ne prouvent pas une baisse des pannes.
- Une mesure sans données fiables est « non mesurable », ni réussie ni ratée.
- Le client signe le bilan et choisit : continuer, corriger ou arrêter. Son export et l'effacement de ses données sont prêts dans les trois cas.

## 6. La prédiction pendant le pilote

La prédiction est la **tendance d'usure mesurée à la main**, sans boîtier : les pneus d'abord, puis les plaquettes et la batterie. Le reste (échéances, récidives, consommation) est une alerte sur un fait, pas une prédiction.

- **Il faut quatre mesures au moins** (SD-43). Une par mois n'en donne que trois en 60 jours ; une tous les quinze jours en donne cinq, celle du départ comprise. Les anciennes mesures du client se reprennent si le pneu, la date et le compteur sont connus.
- **Un véhicule qui roule peu** s'use moins que l'erreur de l'instrument : l'écran dira « données insuffisantes » ou « aucune usure mesurable ». C'est la bonne réponse.
- **60 jours ne prouvent pas une prédiction** (§38.6). Le pilote collecte les mesures et compare chaque période annoncée aux mesures suivantes. Les seuils sont dans `12-seuils-de-validation.md`. Avant de les atteindre, l'écran affiche « estimation, pas encore vérifiée ».

## 7. Ouvrir, puis fermer le pilote

1. Missions du volet fusionnées, parcours du secteur réussi avec un compte neuf en trois langues (étape 4).
2. Liste de `13-avant-donnees-reelles.md` cochée. Sans elle, aucune donnée réelle.
3. Contenu, situation de départ, cibles et personne qui mesure : signés par le client.
4. 60 jours, une revue par semaine, un point écrit à 30 jours.
5. Bilan signé. Puis test d'intrusion indépendant, **avant** le deuxième client.

**Ce qui manque aujourd'hui et ne dépend pas du code** : l'entreprise volontaire (O-01), l'hébergement et les formalités ANPDP (O-04).
