# Plan d'évolution — Driver & Road Safety Intelligence

| Champ | Valeur |
|---|---|
| Produit | NextTransit Decision Intelligence |
| Domaine fonctionnel proposé | Driver & Road Safety Intelligence (DRSI) |
| Statut | **Cadrage proposé — non approuvé comme périmètre produit et non autorisé à coder** |
| Position dans la feuille de route | Après la première mise en service ; ne retarde pas le MVP ni le pilote |
| Validation métier | Akram |
| Validation technique, sécurité et données | Redha |
| Révision | 30 décembre 2026 |

> **Règle de portée.** Ce document développe le point « Conduite » déjà placé après la première mise en service dans docs/gate-0/PLAN_DE_DEVELOPPEMENT.md. Il ne change ni le périmètre du pilote, ni l'ordre des 51 missions, ni les exclusions de docs/gate-0/09-version-pilote.md. Il ne crée aucune mission exécutable, table, API, permission, dépendance ou module. Toute mise en œuvre exigera une décision séparée et une fiche de mission approuvée.

---

## 1. Pourquoi ce domaine

La sécurité routière ne doit pas être réduite à une note de conducteur ou à une liste d'infractions. Elle doit aider l'entreprise à prévenir les événements dangereux, à comprendre les conditions d'exploitation, à documenter les incidents et à vérifier que les mesures correctives produisent un résultat.

Le domaine proposé couvre le cycle :

**Conducteur et véhicule → affectation → trajet → faits observables → événement de sécurité → preuve → analyse → décision → action préventive → résultat.**

NextTransit doit rester un système d'aide à la décision et de contrôle opérationnel. Il ne devient ni un logiciel de ressources humaines, ni un outil disciplinaire, ni un système de surveillance permanente des personnes.

### Résultats attendus

1. Vérifier, avant un départ, que les éléments documentaires et opérationnels définis par le client sont présents.
2. Relier un trajet à un véhicule et, lorsque cela est légitime et fiable, à un conducteur identifié.
3. Détecter et qualifier des événements uniquement lorsque la source permet réellement de les mesurer.
4. Enregistrer accidents, incidents et quasi-accidents avec leurs preuves, leur contexte et leur suivi.
5. Donner aux responsables une lecture de l'exposition et des risques à l'échelle de l'activité, des véhicules, des trajets et des équipes.
6. Suivre les actions de prévention, la formation et les résultats sans automatiser une sanction ou attribuer une faute.

---

## 2. Compatibilité avec le produit existant

Le cadrage doit réutiliser les capacités existantes au lieu de créer un second système :

| Capacité existante | Réutilisation envisagée | Limite à respecter |
|---|---|---|
| modules/organization et org.person | Référentiel des personnes, sous réserve des droits et finalités autorisés | Pas de fiche personne parallèle ni d'identité recopiée dans les événements |
| modules/assets et mission 3.7 | Actifs, documents et affectations datées | L'affectation d'un actif ne prouve pas à elle seule qui conduisait à chaque instant |
| modules/telemetry et mission 3.44 | Positions reçues, attribution historique du boîtier, qualité et trous de données | La position GPS seule ne prouve ni l'identité du conducteur, ni un freinage, ni une infraction |
| Mission 3.41 | Saisie manuelle par l'application du chauffeur | Cette application ne demande pas la position en continu |
| modules/evidence | Pièces justificatives et traçabilité des preuves | Pas de copie superflue de noms ou de données personnelles dans les pièces et événements |
| modules/maintenance | Défauts du véhicule, inspections, remise en service | Un défaut technique et un événement de conduite restent des faits distincts |
| modules/decision et modules/kpi | Dossiers, décisions, actions, résultats et indicateurs | Pas de second moteur de décision ni de registre parallèle |

Le document maître prévoit déjà que la télématique est optionnelle, que le produit fonctionne sans GPS, que les fonctions liées au conducteur restent éteintes par défaut et qu'aucune note globale ou accusation ne découle d'un calcul. Le présent plan conserve ces décisions.

**Frontière de module à décider plus tard.** Ne pas créer maintenant modules/driver-safety. Après inventaire du code et des propriétaires, Redha décidera si cette capacité appartient au domaine Opérations déjà prévu dans la gouvernance, ou si sa taille justifie un module autonome. Les contrats partagés, migrations communes et permissions attendront cette décision.

---

## 3. Périmètre fonctionnel proposé

### 3.1 Référentiel et habilitation du conducteur

- Référencer le conducteur depuis le référentiel de personnes déjà existant.
- Gérer, si le traitement est autorisé, les catégories de permis, qualifications et documents professionnels pertinents, leurs dates d'effet et d'expiration, et la preuve de leur vérification.
- Distinguer « valide », « expiré », « à vérifier », « absent » et « non applicable » ; une donnée absente n'est jamais considérée comme valide.
- Conserver les affectations conducteur–véhicule–mission avec leurs périodes et leur provenance.
- Prévoir explicitement « conducteur inconnu » lorsque le véhicule est partagé ou que l'identification n'est pas fiable.
- Ne pas inférer une identité à partir de la seule position GPS, d'une carte SIM, d'un téléphone ou d'une habitude de trajet.

Les documents exigibles, catégories de permis, durées, contrôles et éventuelles obligations de temps de conduite doivent être validés par pays, type de véhicule et activité par une personne compétente. Aucune liste juridique ne sera activée sur la seule base d'une hypothèse.

### 3.2 Prévention avant trajet

- Liste de contrôle avant départ adaptée au type d'actif et au secteur : état visuel, pneus, éclairage, freinage déclaré, équipements de sécurité et défauts connus.
- Déclaration d'un défaut ou d'une indisponibilité avec horodatage, compteur, auteur autorisé et preuve éventuelle.
- Contrôle de cohérence avec les inspections et ordres de maintenance ouverts.
- Décision « départ autorisé / départ à confirmer / départ bloqué » uniquement sur la base de règles explicites, configurées et approuvées par le client.
- Toute règle bloquante doit avoir une source, une justification, un responsable, une date d'effet et une procédure de dérogation tracée.

La plateforme ne doit pas inventer les contrôles obligatoires. Le pack sectoriel indique la source officielle et la date de vérification ; à défaut, le contrôle reste informatif.

### 3.3 Trajets et événements de conduite

Événements possibles, activés seulement quand les mesures et la qualité de la source les rendent calculables :

| Événement | Donnée minimale | Ce qui ne suffit pas |
|---|---|---|
| Excès de vitesse par rapport à une limite applicable | Vitesse mesurée, heure, position/tronçon, limite sourcée, marge d'incertitude | Une position GPS seule ou une limite de vitesse non vérifiée |
| Freinage brusque | Accélération longitudinale issue d'un capteur approprié, calibration et seuil validé | GPS seul |
| Accélération brusque | Mesure inertielle ou donnée véhicule adaptée, horodatage et qualité | Variation de vitesse calculée sur des positions trop espacées |
| Virage brusque | Mesure latérale / IMU ou source équivalente documentée | Une simple trace GPS |
| Ralenti excessif | État moteur et durée, via CAN/OBD ou source fiable | Véhicule immobile sans preuve moteur tournant |
| Temps de conduite et repos | Données tachygraphiques ou source réglementaire et technique reconnue | GPS, heure de connexion ou estimation applicative |
| Déviation de trajet | Trajet planifié, trajet observé et qualité cartographique | Une différence de route sans contexte opérationnel |
| Défaut avant départ | Contrôle déclaré et/ou signal technique avec sa source | Un événement télématique ambigu présenté comme défaut confirmé |

Chaque événement conserve au minimum : type, horodatage UTC, actif, trajet si connu, conducteur si identifié de façon autorisée, source, unité, valeur brute ou référence à la mesure, qualité, règle et version utilisées, niveau de confiance, statut de corroboration et lien vers les preuves.

Les seuils ne sont pas universels. Ils sont paramétrables selon le véhicule, la source, le contexte d'exploitation et les règles du pays. Un événement incertain reste « à vérifier » ; il ne devient pas automatiquement une infraction.

### 3.4 Accidents, incidents et quasi-accidents

- Déclarer un accident, incident matériel, blessure signalée ou quasi-accident.
- Distinguer le fait déclaré, le fait corroboré et la conclusion d'une enquête.
- Rassembler les éléments disponibles : déclaration, photos, documents, trajet, inspection, ordre de maintenance et témoignages autorisés.
- Décrire le contexte opérationnel : véhicule, type de trajet, état de la route connu, météo si source disponible, charge si connue, horaire et qualité des données.
- Gérer l'analyse des causes, les facteurs contributifs, les actions, leur responsable, leur échéance et leur vérification.
- Conserver les désaccords et corrections ; ne pas réécrire silencieusement un constat initial.

Le système ne conclut pas automatiquement à la responsabilité du conducteur, de l'employeur, d'un tiers ou du constructeur.

### 3.5 Prévention, coaching et apprentissage

- Construire des plans d'action collectifs ou individuels seulement si la base juridique, les finalités et les droits sont validés.
- Documenter sensibilisation, formation, rappel de procédure et accompagnement, avec preuve de réalisation.
- Comparer avant/après à exposition comparable et avec des données suffisantes.
- Présenter les facteurs de contexte et les limites des mesures.
- Laisser l'évaluation, l'approbation et la clôture à des rôles humains autorisés.

Aucune recommandation générée par IA ne peut constituer seule une décision disciplinaire, une sanction, une conclusion de faute ou une restriction automatique d'emploi.

---

## 4. Maturité des sources et niveau de preuve

La disponibilité des données varie selon le parc. Le produit doit afficher la source et sa maturité ; il ne doit jamais faire passer une estimation pour une mesure.

| Niveau | Source | Exploitation raisonnable | Limites |
|---|---|---|---|
| S0 | Déclarations et contrôles manuels | Pré-départ, incidents déclarés, actions, documents | Dépend de la saisie et de la vérification |
| S1 | Affectation datée + GPS | Distance, trajet, arrêts, exposition géographique, écart de trajet | Conducteur non prouvé ; qualité dépendante de la fréquence et de la précision |
| S2 | GPS + OBD/CAN | Vitesse et états véhicule disponibles, ralenti selon signal disponible | PIDs, calibration et couverture variables selon constructeur |
| S3 | GPS + IMU | Freinage, accélération et virage si capteur correctement installé et calibré | Seuils à valider par appareil et véhicule |
| S4 | Tachygraphe et systèmes certifiés compatibles | Temps de conduite/repos et données réglementaires disponibles | Compatibilité et régime juridique à confirmer |
| S5 | ADAS/DMS, caméra ou dispositifs avancés | Signaux de vigilance, distraction ou aide à la conduite si explicitement justifiés | Très forte sensibilité ; revue juridique, sécurité et acceptation spécifiques |

Une donnée est accompagnée d'une fiche de qualité : source, appareil, période, fréquence, unités, précision connue, calibration, trous, retards, doublons, transformation et limites. Les écarts de couverture sont visibles.

**Confiances séparées :** qualité/confiance de la preuve d'un côté ; confiance de la décision de l'autre. Une alerte n'est jamais plus certaine que ses données d'entrée et ses règles validées.

---

## 5. Indicateurs et analyse du risque

Les premiers indicateurs doivent décrire l'exposition et la prévention, pas classer les personnes. Formules et seuils restent à accepter par Akram et Redha avant mise en œuvre.

| Famille | Indicateurs candidats | Conditions |
|---|---|---|
| Exposition | Kilomètres et heures de conduite couverts par une source qualifiée | Distinguer distance réelle, estimée et absente |
| Événements | Événements corroborés par 1 000 km, par type et gravité | Dénominateur mesuré ; couverture télématique affichée |
| Résultats | Accidents et quasi-accidents rapportés à l'exposition | Définition stable, périmètre et période explicites |
| Pré-départ | Part des départs avec contrôle documenté ; défauts ouverts au départ | Ne pas confondre contrôle rempli et véhicule sûr |
| Conformité | Documents et qualifications valides à la date de l'affectation | Référentiel légal et dates vérifiés |
| Actions | Actions de sécurité ouvertes, échues et clôturées avec vérification | Une action déclarée faite n'est pas un résultat confirmé |
| Données | Part des trajets identifiés, couverture des mesures, taux de trous et retards | Aucune extrapolation silencieuse |

Les ratios individuels ne sont pas activés par défaut. Tout indicateur rattaché à une personne, même indirectement, est soumis à l'analyse de profilage et aux contrôles de confidentialité décrits dans le chapitre 29 du document maître et dans docs/gate-0/04-donnees-personnelles-et-matrice-legale.md.

Pas de score global conducteur, podium, classement, seuil disciplinaire automatique, classement d'équipe destiné à masquer un profil individuel, ni déduction de fraude à partir d'un écart statistique.

---

## 6. Gouvernance, confidentialité et sécurité

Les exigences suivantes sont des critères bloquants de conception, pas des options d'interface :

1. **Éteint par défaut.** Toute fonction de suivi individuel, de localisation liée à une personne ou d'analyse comportementale reste désactivée à la livraison et par tenant, jusqu'aux formalités et validations applicables.
2. **Finalité documentée.** Chaque traitement précise finalité, base retenue, responsable, sous-traitant, personnes concernées, source, destinataires, durée et droits.
3. **Validation juridique préalable.** Professionnel du droit et responsable compétent valident les formalités ANPDP, l'information des conducteurs, le régime du profilage, l'étude d'impact si nécessaire, les transferts et les durées.
4. **Accès minimaux.** Permissions séparées pour consulter un conducteur, une affectation, un trajet, un événement, une preuve, un dossier d'incident et des agrégats. Le contrôle serveur et la portée par site priment sur le filtrage UI.
5. **Carnet de lecture.** Chaque consultation de données personnelles sensibles est inscrite au registre/carnet prévu par le produit, y compris les exports.
6. **Minimisation.** Pas de nom dans les événements immuables ou les journaux techniques ; référencer l'identité par une clé protégée. Pas de capture audio/vidéo ou de biométrie par défaut.
7. **Rétention et droits.** Durées configurables après validation juridique ; procédure démontrée de rectification, limitation, effacement/anonymisation et gestion des incidents, sans casser la preuve nécessaire.
8. **Isolation.** RLS forcée, contexte de tenant par transaction, tests inter-clients sur lectures, écritures, exports, traitements asynchrones et pièces jointes.
9. **Séparation des tâches.** Requester ≠ Approver ≠ Executor ; toute dérogation de sécurité est motivée et auditée.
10. **Pas de sanction automatisée.** L'IA peut aider à résumer des preuves ou proposer une vérification ; elle ne conclut pas à une faute, ne note pas un conducteur et ne décide pas d'une sanction.

Le document de référence indique que la loi 18-07 s'entend modifiée par la loi 25-11 du 24 juillet 2025. La présente fiche ne constitue pas un avis juridique et ne prétend pas déterminer le régime de chaque traitement. Les règles du pack Algérie doivent être reliées à des sources officielles, datées et relues par un professionnel compétent.

---

## 7. Expérience produit proposée

L'interface doit servir une décision et son dossier, pas multiplier les tableaux de bord.

| Espace | Question à résoudre | Contenu |
|---|---|---|
| Pilotage sécurité | Où l'entreprise doit-elle agir en priorité ? | Signaux corroborés, exposition, incidents ouverts et actions échues, avec couverture des données |
| Pré-départ | Le départ peut-il être confirmé ? | Checklist, documents, défauts connus et décision explicable |
| Trajet | Que savons-nous réellement du trajet ? | Parcours, événements datés, source et trous de mesure |
| Conducteur | Quels éléments autorisés sont à vérifier ? | Référentiel minimal, documents et historique d'affectations selon droits |
| Incident | Quelles preuves et actions expliquent cet événement ? | Chronologie, pièces, facteurs contributifs, décisions et suivi |
| Prévention | Les actions réduisent-elles le risque observé ? | Actions, formation, tendances agrégées, limites et résultats |

Conserver les principes de l'application chauffeur déjà définis : priorité à la saisie terrain, fonctionnement hors ligne lorsqu'il est prévu, source visible, aucune position continue demandée à l'application.

---

## 8. Phasage de réalisation proposé

Ce phasage est post-MVP. Il ne crée pas de priorité avant le pilote.

| Phase | Contenu | Porte de sortie |
|---|---|---|
| **DRS-0 — Découverte et conformité** | Inventaire du code, des flux, des sources et des obligations ; entretiens métiers ; analyse juridique et des risques ; définition du vocabulaire et des rôles | Validation écrite d'Akram et Redha ; sources officielles et finalités validées |
| **DRS-1 — Fondations manuelles** | Référentiel minimal, documents autorisés, affectations contrôlées, checklist de départ, registre d'incidents et actions ; aucune surveillance individuelle automatique | Parcours manuel testé, preuves traçables, contrôle d'accès et RLS validés |
| **DRS-2 — Événements télématiques** | Catalogue des signaux, ingestion GPS/OBD/IMU compatible, rapprochement trajet–actif–conducteur avec incertitude explicite | Chaque signal a sa source, son unité, sa qualité, un test positif et un test de rejet |
| **DRS-3 — Prévention et apprentissage** | Analyse d'exposition, facteurs de risque, plans de prévention, coaching et comparaison avant/après | Mesures réelles suffisantes, revue humaine, seuils validés et résultats évalués |
| **DRS-4 — Capacités avancées optionnelles** | Tachygraphe, ADAS/DMS ou autres sources avancées uniquement si marché, matériel et droit le justifient | Étude technique, juridique, sécurité, coûts et consentement/acceptation applicables validés séparément |

### Ordre recommandé

Commencer par la prévention manuelle et la gestion des incidents, qui apportent une valeur sans exiger un boîtier. Ajouter les événements télématiques lorsque la source est disponible et qualifiée. N'envisager les dispositifs intrusifs ou avancés qu'après preuve d'un besoin réel et revue juridique renforcée.

---

## 9. Contrats et architecture à cadrer avant tout code

La fiche de mission future devra d'abord examiner les tables et contrats présents. Les objets conceptuels à couvrir, sans imposer de schéma, sont :

- référence de conducteur adossée à org.person ;
- qualification/document et période de validité ;
- affectation à un actif et/ou trajet, avec période, auteur et source ;
- contrôle avant départ et défaut observé ;
- trajet et événements de conduite issus d'une source déclarée ;
- incident, enquête, facteurs contributifs, preuves et actions ;
- formation ou action de prévention, si le traitement est validé ;
- registre de règles et de seuils versionnés.

Les événements, décisions et preuves restent dans leurs domaines propriétaires. Ne pas dupliquer les personnes, les affectations, les pièces jointes, les dossiers ou le registre KPI.

Les futurs contrats devront préciser : identifiants tenant/site, permissions, pagination, limites de lecture, états de corroboration, provenance, idempotence, transitions autorisées et erreurs métier. Les migrations partagées et packages/contracts nécessitent l'accord technique prévu par docs/agents.md.

---

## 10. Tests et critères d'acceptation

Aucune mise en production sans preuves couvrant au minimum :

- Isolation de deux puis trois tenants sur chaque table, endpoint, export et worker touché.
- Refus d'accès hors site et hors permission ; tests d'identifiants devinés et d'accès support.
- Fonction éteinte par défaut, blocage si les formalités requises ne sont pas enregistrées, et arrêt effectif de la collecte lorsque le mode est désactivé.
- Affectation ambiguë, conducteur inconnu, véhicule partagé, changement de conducteur en cours de période et boîtier déplacé.
- GPS seul ne produit jamais un freinage brusque, une fatigue ou une identité.
- Capteur absent, unité inconnue, calibration périmée, mesure hors plage, horloge incorrecte, doublon, retard, trou et source contradictoire.
- Limite de vitesse inconnue ou non sourcée : aucun excès de vitesse déclaré.
- Incident déclaré puis contesté/corrigé : conservation de la chronologie et distinction entre déclaration et fait corroboré.
- Données personnelles absentes des logs, événements, métriques techniques et exports non autorisés.
- Carnet de lecture, rétention, rectification/effacement et procédure de violation testés.
- Aucun indicateur n'apparaît si le dénominateur ou la couverture de données est insuffisant.
- FR/AR/EN, RTL, écran mobile, saisie hors ligne et reprise après interruption.
- Validation indépendante, pnpm verify vert sur la branche, puis revue par un contrôleur qui n'a pas écrit le code.

---

## 11. Décisions à obtenir avant de transformer le plan en missions

| Question | Décideur | Pourquoi elle bloque le code |
|---|---|---|
| Quels secteurs et types de véhicules viser en premier ? | Akram | Les contrôles et les événements diffèrent selon l'activité |
| Quelle finalité précise justifie l'identification du conducteur ? | Akram + juriste + Redha | Évite un traitement de surveillance sans nécessité démontrée |
| Quelle base, quelles formalités ANPDP et quelle information des conducteurs ? | Juriste / responsable de traitement | Condition préalable aux données réelles |
| Quels documents et règles officielles par catégorie de véhicule ? | Akram + spécialiste réglementaire | Pas d'alerte réglementaire fondée sur une hypothèse |
| Quelles sources matérielles existent réellement dans le parc pilote ? | Akram + Redha | Détermine les signaux mesurables et les coûts |
| Où s'arrête le module Opérations et où commence la sécurité routière ? | Redha | Évite un doublon et respecte les propriétaires de modules |
| Quels rôles peuvent consulter données personnelles, événements et preuves ? | Akram + Redha | Contrôle d'accès et séparation des tâches |
| Quels indicateurs sont acceptables, et à quel niveau d'agrégation ? | Akram + juriste | Évite le profilage et les classements individuels |

---

## 12. Exclusions explicites

- Aucun suivi de position depuis l'application chauffeur.
- Aucun score global, classement, podium ou comparaison publique des conducteurs.
- Aucune identification automatique du conducteur à partir du GPS.
- Aucune reconnaissance faciale, biométrie, écoute ou enregistrement vidéo/audio par défaut.
- Aucune détection de fatigue présentée comme diagnostic médical.
- Aucune conclusion automatique de faute, négligence, fraude ou responsabilité.
- Aucune sanction, exclusion de mission ou décision d'emploi automatisée.
- Aucune limite, seuil, obligation ou durée légale inventée.
- Aucun fournisseur télématique, capteur, service cloud ou coût supplémentaire choisi sans étude et accord.
- Aucune donnée réelle avant validation des formalités, contrats, sécurité, hébergement, transferts et conservation.

## Références internes à lire avant une mission

- docs/gate-0/PLAN_DE_DEVELOPPEMENT.md — « Après la première mise en service » et « Feuille de route après le MVP ».
- docs/gate-0/09-version-pilote.md — limites du pilote et suivi par conducteur exclu du pilote.
- docs/gate-0/04-donnees-personnelles-et-matrice-legale.md — lignes D-04 à D-06 et D-17, profilage, géolocalisation et formalités.
- docs/missions/3.7-documents-et-affectations.md — affectations, personnes et droits.
- docs/missions/3.44-positions-gps-partie-1.md — attribution historique des boîtiers, GPS et confidentialité.
- docs/agents.md et CLAUDE.md — propriétaires, contrôle indépendant, contrats partagés et interdiction de fusion sans accord.

**Décision attendue :** valider ou amender ce cadrage avant de rédiger la première fiche DRS-0. D'ici là, le présent document est une référence de discussion uniquement ; aucun développement ne doit en découler.
