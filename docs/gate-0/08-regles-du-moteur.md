# Règles du moteur décisionnel

| Champ | Valeur |
|---|---|
| Date | 22 décembre 2026 |
| Accord | Lot 1 accepté par le porteur le 22/12/2026. **Les lots 2 et 3 sont une réserve : rien ne s'y code sans nouvel accord.** Les missions 3.24 à 3.34 du plan puisent dans le lot 3 ; chaque règle attend l'accord d'Akram dans la fiche de sa mission |
| Référence | Document maître, §9.9, §13.2, §14.7, §14.11, §14.12, §33.2, annexes H, J et P |
| Présentation | [Plan proposé au porteur](https://claude.ai/artifact/T59nRrsCXKYLmvdFK9LnVb) |

Les gravités et les formes ci-dessous sont des HYPOTHÈSES, à confirmer par Akram. Il reste aussi à fixer, pour chaque alerte croisée, son responsable et son délai (§14.11).

**Seuils.** Les règles croisées n'ont aucune valeur par défaut : marges, délais, distances et montants viennent du client. Les règles CAE non plus depuis la mission 3.12 : l'annexe P n'y est pas reprise, et le client fixe chaque limite (écart n° 30).

## 1. Principes

1. **Un fait, une alerte.** Si deux règles voient la même chose, la plus précise parle et l'autre s'ajoute comme preuve. Deux pannes indépendantes ne sont jamais fusionnées (§13.2).
2. **Observation d'abord.** Sans seuil confirmé, la règle tourne sans alerter le client (ARB-57). Les exceptions de sécurité restent.
3. **Donnée absente, pas de conclusion** : « en attente de réglage » ou « en attente de données ».
4. **Un fait à vérifier, jamais une faute.** Ni vol, ni fraude, ni classement de personnes.
5. **Une règle peu utile part en revue** (SD-10).
6. **Aucun code propre à un secteur.** Seuls les réglages changent, en km ou en heures.

Chaque règle est livrée avec ses cinq cas de référence (§33.2), un test d'isolation et ses textes en français, arabe et anglais.

## 2. Règles déjà prévues

L'annexe J rattache 20 règles à V1. Sept répètent quatre règles CAE. Une seule alerte est levée, sous le code CAE (fusion à confirmer par Akram).

| Règle CAE | Règles de l'annexe J fondues dedans |
|---|---|
| CAE-01 | P0-PM-01, P0-PM-02 |
| CAE-03 | P2-REP-01 |
| CAE-05 | P0-DOC-01, P0-DOC-02, P0-DOC-03 |
| CAE-06 | DQ-ODO-02 |

P2-REP-01 surveille aussi une durée entre pannes courte pour la classe, absente de CAE-03. La mission 3.12 la montre par l'indicateur FL-15, sans alerte (décidé par Claude sur délégation, à revoir par Akram).

Les six règles CAE sont écrites par la mission 3.12. CAE-06 remplace DQ-RDG-01, le contrôle des relevés de la 3.25 : un même fait n'a qu'une règle.

Les treize autres reçoivent une mission. Les missions 3.4 et 3.6 en calculent déjà une partie ; la 3.22 ajoute l'alerte, son responsable et son délai.

| Mission | Règles |
|---|---|
| 3.22 | P0-INS-02, P0-INS-03, P0-DEF-01, P0-FUL-01, P0-FUL-02, P0-WO-01, P0-WO-02, DQ-ODO-01, DQ-SRC-01, P2-COS-01, DC-OPN-01 |
| 3.22, première partie | P0-INS-02, P0-INS-03, P0-FUL-01 et P0-FUL-02 sont écrites, avec P0-INS-04 pour les autres points mesurés. Les « deux pleins trop rapprochés » de P0-FUL-02 restent à faire |
| 3.35 | DC-ACT-01, DC-OUT-01 : les actions et les revues de résultat naissent dans cette mission |

## 3. Lot 1 : neuf règles croisées, dans le MVP

| N° | Règle | Faits rapprochés | Forme | Elle se tait si | Mission |
|---|---|---|---|---|---|
| 1 | À l'arrêt, mais utilisé | Immobilisation ouverte ; compteur qui avance ou plein enregistré | Alerte haute | L'écart reste sous la marge du client pour les essais et déplacements d'atelier | 3.23, première partie |
| 2 | Utilisé avec un document expiré | Date du document ; relevé ou plein postérieur | Alerte haute, jointe à celle de CAE-05 | Le client n'a pas déclaré ce document exigé | 3.23, seconde partie |
| 3 | Roule sans plein enregistré | Compteur qui avance ; aucun plein sur la distance ou les heures fixées | Alerte moyenne | Les pleins ne sont pas suivis pour cet actif | 3.23, première partie |
| 4 | Réparation sans ordre de travail | Dépense de pièces ou d'atelier ; aucun ordre proche de la date | Alerte moyenne | La dépense est sous le montant fixé par le client | 3.23, première partie |
| 5 | Dossier sans décideur possible | Dossier à décider ; aucun compte actif habilité, autre que celui qui l'a préparé | Alerte moyenne | Une autre personne habilitée existe | 3.23, première partie |
| 6 | Un seul arrêt au lieu de deux | Actif à l'atelier ; autre entretien bientôt dû | Suggestion dans l'ordre de travail | L'autre entretien dépasse le délai de regroupement choisi | 3.23, seconde partie |
| 7 | Dépense peut-être saisie deux fois | Même fournisseur, même montant, dates proches | Contrôle ambre à l'import (§9.9) | Les numéros de facture diffèrent, ou la dépense est déclarée périodique | 3.2 |
| 8 | Dépense sur un actif sorti du parc | Actif sorti ; dépense datée d'après la sortie | Contrôle ambre à l'import | Date de sortie inconnue : ligne seulement à vérifier | 3.2 |
| 9 | Prix au litre anormal | Montant et litres ; prix réglé par le client | Contrôle ambre à l'import | Les litres ou le prix de référence manquent | 3.2 |

**Précisions**

- Règle 1 : une seule des deux preuves suffit, un compteur qui avance pendant l'arrêt ou un plein daté pendant l'arrêt ; les deux donnent une seule alerte. Une facture de réparation à cette période est normale et ne compte pas. Quand elle se déclenche, DQ-ODO-01 s'ajoute comme preuve ; quand elle se tait, DQ-ODO-01 reste active.
- Règle 2 : ce n'est pas une affirmation juridique. La liste des documents exigés vient du client.
- Règle 5 : le produit ne connaît pas les congés. Il voit les comptes désactivés et les droits expirés.
- Règle 7 : le fichier dit ce qui est saisi, pas ce qui est payé.

**Données à ajouter, à confirmer par Redha :** numéro de facture facultatif et mention « dépense périodique » dans le fichier de dépenses (règle 7) ; date de sortie d'un actif (règle 8) ; valeur de remplacement saisie par le client (P2-COS-01). Sans elle, P2-COS-01 affiche « en attente de données ».

## 4. Réserve, lot 2 : après les premiers retours

| N° | Règle | Ce qu'elle signale | Où |
|---|---|---|---|
| 10 | Report répété | La même alerte ou le même dossier est repoussé plusieurs fois | Alerte |
| 11 | Actif sans nouvelles | Ni relevé, ni inspection, ni ordre, ni dépense depuis le délai fixé | Alerte |
| 12 | Signalement écarté trop vite | Anomalie rejetée, puis panne sur le même système | Alerte |
| 13 | Exceptions devenues habituelles | Trop de signatures ou de décisions par exception dans un dépôt | Alerte au responsable |
| 14 | Transfert sans arrivée confirmée | Actif parti d'un site, jamais reçu par l'autre | Alerte |
| 15 | Décision démentie par les faits | Résultat non atteint, ou panne après « ne rien faire » | Revue avancée du dossier |
| 16 | Grosse réparation en fin de vie | Option coûteuse sur un actif déjà au-delà de la part fixée de sa valeur | Rappel au moment de décider |
| 17 | Compte dormant qui peut signer | Droit de décider ou de signer, sans connexion depuis le délai fixé | Alerte à l'administrateur |
| 18 | Fournisseur dominant | Part élevée d'un poste de dépense chez un seul fournisseur | Rapport mensuel |
| 19 | Mois chargé d'échéances | Documents, entretiens et revues qui tombent le même mois | Rapport mensuel |
| 20 | Usage déséquilibré | Dans une même classe, certains actifs s'usent, d'autres dorment | Rapport mensuel |
| 21 | Client qui décroche | Un client du SaaS ne saisit plus rien ; compteurs d'activité seulement | Console de la plateforme |

Règles 13 et 17 : avis d'un juriste, par Akram, si elles désignent une personne.

## 5. Réserve, lot 3 : avec chaque module

Ces modules entrent à l'étape 3 en aide à la décision (missions 3.24 à 3.34 du plan). Les règles 25, 26, 29 à 31 et 34 restent en réserve après la mise en service.

| Module | Règles |
|---|---|
| Stocks et achats | 22 facture sans réception ; 23 pièce sortie sans ordre de travail ; 24 achat d'une pièce déjà en stock dans un autre dépôt |
| Opérations | 25 affectation sans qualification valide ; 26 location alors qu'un engin équivalent est libre ; 27 travail fait, non facturé |
| Contrôle de gestion | 28 engagé au-delà du budget restant (CT-17) ; 29 dépense plus rapide que l'avancement (avertissement précoce d'OP-PRJ-01) |
| Finance | 30 achat fractionné ; 31 coordonnées bancaires changées avant paiement ; 32 client qui paie de plus en plus tard ; 33 mois où la trésorerie ne suit pas |
| Fiscalité | 34 déclaration à revoir, données modifiées après sa préparation |

Règle 25 : avis d'un juriste d'abord, jamais de donnée médicale.

**Ajoutée par la mission 3.25, acceptée par le porteur le 23/12/2026 :** CN-END-01, contrat ou chantier encore ouvert après sa date de fin. Elle lit la date écrite par le client, sans seuil, et reste en observation tant qu'il ne l'active pas. Les quatre autres règles automatiques de la 3.25 ne sont pas des règles de domaine : cible fixée par le client, dossier en retard, import bloqué, relevés en quarantaine.

**Écartées :** note ou classement de conducteurs, score de fraude, accusation automatique, toute règle qui demande une position GPS avant Traccar.
