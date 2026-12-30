# Plan de développement — Conducteurs et sécurité routière
Statut : proposition de plan, non implémenté. Référence initiale : 30/12/2026.
Périmètre : NextTransit, décisions de prévention et sécurité routière. Priorité : H1 ciblé avant extension. Ce document ne modifie pas le statut des missions existantes.

## 1. Objectif
Identifier les situations de risque, organiser la prévention, documenter les incidents et suivre les actions, sans confondre véhicule, conducteur et boîtier. La sécurité humaine prime sur l'optimisation des coûts. Aucune sanction automatique, aucun diagnostic de fatigue ni accusation individuelle à partir du GPS.

## 2. Réutilisation du socle
- Organisation et habilitations : missions 1.2 et 1.3 ; actifs et affectations : 2.1 et 3.7.
- Positions : 3.44 première partie (Flespi en essai), seconde partie Traccar ; ne pas modifier son périmètre existant implicitement.
- Preuves et décisions : 2.5, 3.35, 3.36 et 3.37 ; réutiliser les contrats après vérification.
- Isolation : critère de fin de l'étape 3 dans docs/HANDOFF.md. Le pilote réel ne doit pas précéder les validations de confidentialité et de sécurité.
- Avant création de tables ou d'un module, inventorier les personnes, documents et affectations déjà disponibles ; proposer un ADR de propriété de données. Nom technique candidat : driver-safety, non acté.

## 3. Modèle métier cible
- Conducteur : identifiant tenant, statut, rattachement organisationnel, qualifications et dates de validité ; données minimales, aucun numéro de document dans les journaux.
- Affectation conducteur/actif : intervalle semi-ouvert, source, confiance et auteur. Empêcher les chevauchements incompatibles ; absence ou conflit = attribution inconnue.
- Trajet : actif, intervalle, distance, durée, source et qualité. Un trajet peut rester sans conducteur. Une affectation historique ne doit pas être réécrite lors d'une correction ; conserver la piste d'audit.
- Événement de sécurité : catégorie, temps, actif, conducteur facultatif, source, preuves, confiance et état de revue. Distinguer signal, fait corroboré et hypothèse.
- Incident / quasi-accident : déclaration, gravité, circonstances, preuves, investigation, mesures et clôture. Ne pas exiger de télématique.
- Contrôle et action : responsable, échéance, statut, résultat ; validation indépendante lorsque nécessaire. L'IA conseille, la politique gouverne, l'humain autorise.

## 4. Séquence proposée

### H1 — Fondations, manuel + GPS facultatif
| Lot | Livrable | Critère d'acceptation |
|---|---|---|
| DS-01 | Inventaire, ADR, droits et registre minimal | Pas de duplication de personnes ; RLS et accès par site testés |
| DS-02 | Qualifications, échéances, affectations | Conflits et périodes historiques testés ; import manuel possible |
| DS-03 | Trajets et attribution | GPS sans conducteur reste non attribué ; trous et retards visibles |
| DS-04 | Déclaration incident et quasi-accident | Création manuelle, preuves et correction auditée ; isolement prouvé |
| DS-05 | File de revue et actions | Signal → preuve → décision → action → résultat ; pas d'automatisme |
| DS-06 | Indicateurs et écrans courts FR/AR/EN | Périmètre et dénominateurs visibles ; données manquantes explicites |

Ordre conseillé : DS-01 → DS-02/04 → DS-03 → DS-05 → DS-06. Priorité initiale : transport et parc pilote, sans rendre la télématique obligatoire. Chaque lot doit avoir sa fiche de mission, ses contrats et ses tests avant fusion.

### H2 — Télématique avancée, après H1 validé
- DS-07 : adaptation fournisseur pour IMU/OBD/CAN et qualité du signal. Pas de freinage brusque déduit du GPS seul sans validation technique de l'algorithme.
- DS-08 : zones et risques de trajet, seuils configurables par tenant et versionnés ; vitesse uniquement si source et limites applicables vérifiées.
- DS-09 : connecteurs temps de conduite et repos / tachygraphe si disponibilité et conformité vérifiées. Données non disponibles = inconnu.
- DS-10 : exposition et coaching collectif, validation humaine avant toute action individuelle.

### H3 — Assistance avancée, conditionnelle
- DS-11 : DMS/ADAS facultatif après évaluation d'impact, validation juridique et technique, gouvernance et essais terrain.
- DS-12 : modèles prédictifs explicables, calibrés et évalués par contexte ; interdiction de décision disciplinaire automatisée.
- DS-13 : retour d'expérience, dérive des modèles, contrôle de biais et possibilité de désactivation. Aucun engagement de performance sans pilote.

## 5. Indicateurs et règles de calcul
- Incidents / million de km = incidents validés × 1 000 000 / km éligibles ; distinguer matériel, corporel et quasi-accident. Dénominateur nul ou qualité insuffisante : non calculable.
- Événements revus / événements éligibles ; actions clôturées dans les délais / actions arrivées à échéance ; documents valides / documents requis.
- Exposition : distance et durée par véhicule, site et période ; ne comparer les conducteurs qu'avec exposition et contexte suffisants, sinon pas de classement.
- Chaque résultat porte période, périmètre, source, fraîcheur, qualité et version de règle. Séparer confiance des preuves et confiance de décision. Seuils non codés en dur.

## 6. Sécurité, confidentialité et conformité
- Tenant → organisation → site → actif/conducteur ; RLS sur toutes les nouvelles tables, tests SELECT/INSERT/UPDATE/DELETE en SQL direct et API.
- Droits distincts : lecture opérationnelle, déclaration, enquête, approbation et administration ; séparation demandeur/approbateur/exécutant pour décisions sensibles.
- Journaliser accès, export, correction, suppression et accès support ; masquer les identifiants sensibles. Conservation configurable dans les bornes légales, avec suppression contrôlée.
- Country Pack DZ : vérifier auprès des sources officielles et conseil compétent les obligations applicables (sécurité routière, permis, temps de conduite, protection des données) avant activation réelle ; aucune règle légale supposée universelle. FR/AR/EN dès H1.
- Pas de surveillance hors mission, pas de géolocalisation privée par défaut ; définir finalité, accès, durée et procédure de contestation/correction. Analyse d'impact avant traitement à risque.

## 7. Contrats et interfaces à spécifier
- Endpoints candidats : /drivers, /driver-assignments, /trips, /safety-incidents, /safety-events, /safety-actions. Noms et versions à confirmer.
- Idempotence par source et identifiant externe ; temps événement vs réception ; correction versionnée ; pagination et filtrage par périmètre autorisé.
- Écrans orientés décisions : À prévenir, Incidents à examiner, Actions en retard, Conformité documentaire. Une carte ouvre les preuves, pas seulement un score.
- Intégration asynchrone avec telemetry via contrat explicite et propriétaire validé ; aucun accès croisé non autorisé aux tables.

## 8. Tests et gates
1. Contrats/types, build, lint ciblé, traductions et frontières de modules.
2. Testcontainers PostgreSQL : isolation intertenant, site, rôle, ID deviné, support, tâches simultanées/rejouées.
3. Tests temporels : affectations chevauchantes, trajet à cheval sur deux affectations, retard, doublon, heure future, correction historique, fuseau et repos.
4. Qualité : GPS absent, imprécis, trou de trajet, source contradictoire, distance nulle ; aucun score trompeur.
5. Sécurité : téléchargement et accès aux preuves, audit, rétention, export, suppression, absence de données sensibles dans logs.
6. Validation métier : jeu fictif de trois secteurs, incidents manuels sans GPS, revue humaine et résultat traçable.
7. Pilote : validation du responsable métier et de la gouvernance données ; rapport de couverture et limites. Ne pas bloquer la correction d'isolation en cours ni déclarer un gate réussi sans preuve.

## 9. Décisions à faire valider avant code
- Propriété des données conducteur et documents existants ; limites entre organization, assets, telemetry et domaine sécurité.
- Périmètre H1, rôles, conservation, finalités, sources autorisées et règles d'attribution.
- ADR de module, schéma et migration additive ; stratégie de retour arrière.
- Numérotation officielle des missions dans le plan maître. DS-01 à DS-13 sont des identifiants provisoires, non des missions déjà approuvées.

## 10. Principe fondateur validé par le porteur — 30/12/2026

**Un système de prévention, de preuves, de responsabilité et de réduction mesurable du risque.**

NextTransit n'est pas un système de notation punitive des conducteurs. Le domaine vise à comprendre où, pourquoi et dans quelles conditions le risque apparaît, puis à mesurer l'efficacité des mesures décidées.

### Six piliers
1. Prévention : détecter les situations à risque avant l'accident.
2. Preuves : distinguer les faits, les signaux et les hypothèses.
3. Responsabilité : examiner les responsabilités opérationnelles et organisationnelles, sans présumer la faute individuelle.
4. Décision : arbitrage humain fondé sur les preuves et la politique applicable.
5. Réduction du risque : comparer les résultats à l'exposition et au contexte.
6. Apprentissage : améliorer les contrôles et documenter les retours d'expérience.

### Analyse systémique obligatoire
Chaque dossier examine, selon disponibilité : conducteur et formation ; véhicule et maintenance ; route et environnement ; chargement ; organisation, délais et amplitude de mission ; fiabilité de la source. Un facteur inconnu reste inconnu. Aucune conclusion individuelle automatique à partir d'un signal télématique.

### Chaîne décisionnelle cible
DATA → EVIDENCE → RISK SIGNAL → CORRELATION → CONTROL CASE → DECISION → ACTION → RESULT → LEARNING.

Le dossier conserve : période, périmètre, sources, qualité, hypothèses, causes retenues ou écartées, auteur, approbateur, actions, échéances et résultat. La décision et la preuve restent distinctes.

### Exemple de scénario de référence pour les tests
Plusieurs freinages présumés sur un même axe, concernant plusieurs conducteurs. Vérifier d'abord que la source permet réellement de mesurer le freinage. Examiner l'état des véhicules, le chargement, les conditions routières et les délais de mission. Un signal commun ne prouve pas à lui seul une cause commune.

Actions candidates soumises à décision humaine : inspection, modification d'itinéraire, révision des délais, formation ciblée. Comparer avant/après avec distance éligible, période, couverture des données et contexte. Si le dénominateur ou la qualité est insuffisant, résultat non concluant.

### Mesure de la réduction du risque
- Taux d'incidents validés par million de km éligibles, avec période et périmètre.
- Taux d'événements validés par 1 000 km uniquement pour les sources qualifiées.
- Taux de clôture des actions à échéance et délai de traitement.
- Couverture des données : distance éligible / distance connue ; afficher les données manquantes.
- Comparaison avant/après : afficher valeurs absolues, exposition et limites ; pas de promesse de causalité sans preuve.
- Ne pas utiliser l'absence de déclaration de quasi-accidents comme preuve automatique d'amélioration.

### Garde-fous d'acceptation supplémentaires pour H1
- GPS seul : aucune attribution certaine du conducteur sans affectation fiable ; aucun diagnostic de fatigue ou de distraction.
- Plusieurs causes possibles : le dossier doit permettre une cause organisationnelle ou matérielle sans faute conducteur.
- Données insuffisantes : aucune décision automatique, indicateur indisponible ou non concluant.
- Actions : responsable, échéance, preuve de réalisation et revue humaine du résultat.
- Confidentialité : accès au dossier limité au besoin métier ; journalisation et contestation/correction selon règles applicables.
- Validation pilote : au moins un scénario manuel sans télématique, un scénario multi-conducteurs et un scénario de données contradictoires ; mesurer couverture et résultats avant extension.
