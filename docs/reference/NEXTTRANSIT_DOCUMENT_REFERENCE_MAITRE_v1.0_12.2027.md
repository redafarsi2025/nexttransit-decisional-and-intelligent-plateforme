# NEXTTRANSIT DECISIONAL AND INTELLIGENT PLATEFORME — DOCUMENT DE RÉFÉRENCE MAÎTRE
## Version 1.0 – 12.2027
### Plateforme d'intelligence opérationnelle et décisionnelle, multi-tenant et multi-activité

| Champ | Valeur |
|---|---|
| Référence | NT-REF-MAITRE v1.0 – 12.2027 |
| Date de rédaction | 19 décembre 2026 ; **édition 8 du 23 décembre 2026** (changements : annexe O) |
| Sens de « 12.2027 » | Échéance visée pour le produit, **pas** une date de publication (O-21) |
| Règle de gel | La signature du chapitre 43 fige cette édition comme base du Gate 0, pas jusqu'en décembre 2027. Le document est relu à la sortie de chaque gate ; toute évolution suit le §1.2 et crée une édition datée |
| Contrôle de complétude | 43 chapitres et 16 annexes (A à P). La dernière ligne est « Fin du document de référence maître v1.0 – 12.2027 ». **Si elle manque, la copie est tronquée et ne doit pas être évaluée ni signée** |
| Statut | **Édition 5 approuvée le 19/12/2026 (chapitre 43) ; les éditions 6 et 7 y reportent les décisions prises le même jour. L'édition 8 reporte celles du 20 au 23/12/2026 ; sa fusion par le porteur vaut accord sur ce report (chapitre 43). Référence unique du projet. Cadrage accepté le 20/12/2026 ; développement en cours, dont l'avancement se lit dans `docs/HANDOFF.md`, jamais ici.** |
| Sources consolidées | Référentiel maître Greenfield V1.1 (19/12/2026) ; documentation NextTransit : IT Developer Instructions v1 (10 documents, 05/12/2026), Building Architecture v1.0 (02/12/2026), Development Handoff v1.0 (04/11/2026), Platform Experience Specification v3.0 (31/10/2026) |
| Effet après validation | Remplace toutes ces sources pour la conception et le développement |
| Marché de départ | Algérie ; transport, logistique et BTPH |

---

# À lire en premier

**Ce que nous construisons.** Une plateforme SaaS d'aide à la décision pour toute l'activité d'une entreprise, dont la maintenance n'est qu'un domaine. Elle transforme des données dispersées en informations qualifiées, puis en preuves, en décisions tracées, en actions et en résultats mesurés. Elle fonctionne en français, en arabe et en anglais, avec le français par défaut. Elle fonctionne aussi sans GPS. La télématique, avec Traccar auto-hébergé, est une option que chaque client active.

**Comment les sources se complètent.** Le référentiel Greenfield V1.1 décrit la plateforme : isolation des clients, données, preuves, règles, jumeau numérique, salle de contrôle, conformité. Il ne décrit aucun module métier en détail. La documentation NextTransit décrit huit modules métier, 112 écrans, 134 indicateurs, 77 règles d'alerte, 43 rapports, les boucles d'apprentissage et le premier pilote. Elle ne décrit ni la réglementation algérienne des données en détail, ni la télématique, ni l'exploitation du SaaS. Ce document assemble l'ensemble et tranche les contradictions au chapitre 2.

**Ce qu'on livre d'abord (H1).** Le socle multi-tenant, la boucle de décision complète, les modules Actifs et Maintenance, la saisie terrain hors ligne, la salle de contrôle, le pack pays Algérie et trois packs sectoriels : transport, logistique et BTPH. S'y ajoute, depuis le 22/12/2026, une aide à la décision dans chaque domaine de l'entreprise (§3.4). Le premier parcours à faire fonctionner de bout en bout est celui-ci :

`actif enregistré → anomalie signalée → dossier et décision → ordre de travail → pièce → réparation et preuve → vérification et remise en service → disponibilité, coût et résultat mesuré`

**Ce qu'on ne livre pas en H1.** Versions complètes des stocks, des opérations et du contrôle de gestion, écritures comptables, calcul fiscal, paie, audit, modèles physiques M1 à M6 actifs, agents IA. Traccar et Flespi suivent la première mise en service. Ces capacités sont spécifiées ici pour que le socle les accepte sans refonte.

**Comment on saura que cela marche.** Un opérateur réel utilise le produit pendant 60 jours avec sa vraie flotte, sans boîtier GPS obligatoire. Huit mesures, fixées avant le départ, disent si le pilote a réussi (§38.6).

**Où en sont les décisions de démarrage.** Le détail et les autres décisions ouvertes figurent au chapitre 40.

| ID | Décision | État au 23/12/2026 |
|---|---|---|
| O-01 | Secteurs et client pilote | **Décidé :** transport, logistique et BTPH. Le client pilote est cherché avec un MVP opérationnel, puis nommé avant le pilote de 60 jours |
| O-02 | Reprise de l'ancien dépôt | **Décidé :** règles CAE réécrites à partir de leur logique et de leurs tests ; chaîne Traccar réécrite ; marque reprise |
| O-03 | Horloges d'immobilisation et de préventif | **Adopté comme HYPOTHÈSE** jusqu'à l'accord du premier client |
| O-04 | Hébergement et formalités auprès de l'ANPDP | **Ouvert.** Bloque toute donnée réelle et le pilote, pas le développement |
| O-05 | Moyens et calendrier | **En partie :** développement à plusieurs agents ; temps humain de relecture à préciser ; aucune date engagée |

---

# Sommaire

**Partie I — Cadre**
1. Objet, autorité et mode de lecture
2. Arbitrages et décisions structurantes
3. Vision, positionnement et horizons
4. Principes directeurs et politique sans logiciel payant

**Partie II — Plateforme commune**
5. Architecture globale et services partagés
6. Modèle universel multi-tenant et sémantique métier
7. Sémantique des valeurs : nature, qualité, confiance
8. Modèle de données et événements
9. Données entrantes : import, qualité, saisie hors ligne
10. Télématique optionnelle et Traccar auto-hébergé
11. Jumeau numérique
12. Salles de contrôle

**Partie III — Intelligence décisionnelle**
13. Boucle Données → Apprentissage
14. Règles, politiques et décisions
15. Workflows, tâches et horloges
16. Indicateurs, écarts, coûts et valeur
17. Modèles physiques M1 à M6 et VHI
18. Place de l'automatisation et de l'IA

**Partie IV — Modules métier**
19. Cadre commun à tous les modules
20. Actifs
21. Maintenance
22. Stocks et approvisionnements
23. Opérations et ressources
24. Comptabilité et finance
25. Fiscalité
26. Contrôle de gestion et performance
27. Audit, risques et conformité
28. Signaux externes (extension future)

**Partie V — Conformité, sécurité et expérience**
29. Réglementation algérienne et données personnelles
30. Sécurité, isolation et audit technique
31. Expérience utilisateur, rôles, langues et terrain

**Partie VI — Réalisation et exploitation**
32. Architecture technique
33. Stratégie de tests et définition de terminé
34. Capacité, performance et objectifs de service
35. Exploitation du SaaS et reprise d'activité
36. Entrée, sortie et migration d'un client
37. Rétention, quotas, portabilité et offres
38. Feuille de route
39. Risques et décisions d'architecture
40. Décisions ouvertes
41. Glossaire
42. Références
43. Validation

**Annexes** : A. ERD logique · B. Catalogue des 134 indicateurs · C. Événements métier · D. Machines à états · E. Matrice de tests par gate et par module · F. Registre des dépendances · G. Fiche de modèle · H. Règles candidates CAE v0 · I. Traçabilité des sources · J. Catalogue des 77 règles d'alerte · K. Catalogue des 43 rapports · L. Index des 112 écrans · M. Règles fiscales et légales candidates · N. Exigences et épopées du premier lot · O. Changements des éditions 2 à 8 · P. Inventaire des seuils par défaut

---

# PARTIE I — CADRE

# 1. Objet, autorité et mode de lecture

## 1.1 Objet

Ce document définit le produit, l'architecture, les modules, les indicateurs, les règles de conformité, les critères d'acceptation et l'ordre de construction de NextTransit Decisional and Intelligent Plateforme, appelé « NextTransit » dans la suite. Il s'adresse au porteur, aux développeurs, aux responsables métier pilotes, aux juristes et aux personnes chargées de l'exploitation.

## 1.2 Autorité

Après validation, ce document est la référence unique. En cas de divergence avec une source antérieure, il prévaut. Toute évolution suit cinq étapes : demande identifiée, justification, analyse d'impact (architecture, données, sécurité, coûts, exploitation), décision documentée, nouvelle version. Les annexes peuvent être versionnées séparément si le manifeste de release cite leur version.

## 1.3 Nouveau dépôt et sort de l'existant

Le produit est construit dans un nouveau dépôt, créé seulement après validation des décisions du Gate 0 et du schéma noyau. Rien de l'ancien dépôt n'est présumé valide : ni code, ni schéma, ni migration, ni règle, ni écran.

Un module existant peut être repris **uniquement** par une fiche de reprise individuelle : besoin couvert, conformité à ce document, tests rejoués, licence, revue de sécurité, décision signée. La reprise de données est un chantier séparé (chapitre 36).

## 1.4 Statut des exigences

Trois axes séparés. Une exigence porte au plus une marque par axe.

| Axe | Marque | Signification | Conduite du développeur |
|---|---|---|---|
| **1. Quand** | **SOCLE** | Fondation à prévoir dès le départ, même si la capacité arrive plus tard | Réserver la structure, ne pas simuler la capacité |
| | **H1** | Nécessaire au premier noyau commercial | À livrer avant la sortie du pilote |
| | **H2** | Extension après preuve de valeur H1 | Spécifié, non engagé |
| | **H3** | Vision avancée | Dossier de conception dédié obligatoire |
| **2. Approbation** | Aucune marque | Exigence normative pour son lot | Construire |
| | **PROPOSÉ** | Ajout de conception non approuvé par le porteur | Ne pas activer sans approbation |
| | **OUVERT** | Définition, autorité ou validation manquante ; une décision `O-xx` est citée | Ne pas calculer, ne pas afficher, ne pas coder en dur |
| **3. Certitude d'une valeur** | Aucune marque | Valeur issue d'une décision ou d'un texte vérifié | Appliquer |
| | **HYPOTHÈSE** | Valeur de départ à régler avec le client | Instrumenter, afficher la marque, suivre l'annexe P |

**Priorité quand plusieurs marques se combinent.** OUVERT l'emporte sur PROPOSÉ, et PROPOSÉ sur l'horizon : « H1, OUVERT » veut dire prévu pour H1 mais non livrable tant que la décision manque. Si elle n'est pas prise à la sortie du Gate 0, la capacité quitte H1. HYPOTHÈSE ne retarde pas la construction ; elle interdit seulement d'appliquer la valeur en silence.

## 1.5 Limites des sources

Toutes les sources se présentent comme des spécifications : aucune capacité décrite n'est construite, validée par un client ou approuvée juridiquement. Quatre limites en découlent.

- **Chiffres des maquettes.** Les nombres des écrans d'exemple sont fictifs. Aucun n'est repris ici comme référence ou comme argument commercial.
- **Seuils par défaut.** Ils viennent de la pratique supposée, pas d'une mesure. Ils portent la marque HYPOTHÈSE et se règlent par client.
- **Contenu fiscal, comptable et d'audit.** Les sources disent elles-mêmes que presque aucun texte officiel n'a été vérifié. L'annexe M liste les règles candidates sans en reprendre les montants.
- **Prix et demande.** Les prix cités par les sources sont des hypothèses. Ils ne sont pas repris.

**Ordre de lecture des sources NextTransit.** Le document le plus récent prévaut sur la propriété des données et l'ordre de construction. La Platform Experience Specification reste la base des définitions d'indicateurs, d'alertes, de rapports et d'écrans, puisque les autres documents s'y réfèrent. Les écarts restants sont tranchés au chapitre 2.

## 1.6 Décisions déjà prises par le porteur

Ces décisions ne viennent pas des sources consolidées. Elles ont été prises avant la rédaction de ce document, sauf celles qui portent une date, et s'y appliquent.

| Décision | Conséquence dans ce document |
|---|---|
| L'objectif est une plateforme d'intelligence opérationnelle **et décisionnelle**, pas seulement un outil de gestion | La boucle de décision (chapitre 13) est livrée dès H1. C'est l'innovation visée pour le label startup |
| Algérie d'abord ; secteurs transport, logistique, BTPH | Pack pays `DZ` et trois packs sectoriels livrés en H1 (O-01) |
| Document maître validé avant tout code, puis nouveau dépôt ; reprise de l'existant module par module, avec revérification | §1.3 |
| Moteur nommé CAE, « Contrôle des Actifs et de l'Exploitation », version 0 à six règles sans GPS | Annexe H, à implémenter dans le registre de règles |
| Traccar auto-hébergé en source principale. Flespi opérationnel pour les essais **et** en secours ; son utilisation dépend de la configuration retenue par l'administrateur SaaS (ARB-52) | §10.9 |
| Produit utilisable en français, en arabe et en anglais. Français par défaut, sauf si l'administrateur du tenant choisit une autre langue par défaut (ARB-16) | §31.3 |
| Direction de marque « Cadran » (pétrole et ambre, IBM Plex Sans) ; menu Accueil, Parc, Préventif, Ordres de travail, Pilotage | Chapitre 31 |
| Aucun chiffre, témoignage ou donnée inventés ; aucune valeur par défaut qui fasse illusion | Principe 9, chapitre 7 et annexe P |
| **22/12/2026.** Le produit aide à décider dans toute l'activité de l'entreprise ; il ne se présente jamais comme un logiciel de maintenance | §3.4, ARB-59 |
| **22/12/2026.** Une décision ne disparaît jamais après validation ; huit mécanismes servent tous les domaines | §5.8, §13.7 |
| **23/12/2026.** Cartes et distances calculées sur notre serveur ; application du chauffeur sans aucune position | §9.11, §32.9 |
| **23/12/2026.** Aucune donnée réelle avant une restauration réussie ; aucune promesse prédictive avant une précision vérifiée | §14.12, §33.11 |
| Sans réponse d'Akram ou de Redha, l'équipe retient le choix le plus sain, l'écrit et le marque « à confirmer », dans les limites du §33.14. La fusion reste au porteur (21/12/2026) | §33.14 |

## 1.7 Gates et lots en une page

Un **gate** (G0 à G7) est une étape de construction du socle, avec une preuve de sortie. Un **lot** (V1 à V4) est un ensemble de fonctions métier livré à un client. Le détail figure aux §38.2 et §38.3.

| Gate | Objet | Dépend de |
|---|---|---|
| G0 | Cadrage et décisions | — |
| G1 | Fondation SaaS : isolation, rôles, import, actifs | G0 |
| G2 | Noyau décisionnel : règles, KPI, décisions, ordres de travail | G1 |
| G3 | Jumeau, salle de contrôle, saisie mobile | G2 |
| G4 | Traccar | G1 pour l'ingestion, G3 pour l'affichage |
| G5 | Pack pays Algérie et trois packs sectoriels | G2 |
| G6 | Modèles physiques | G4, et G7 pour les données réelles |
| G7 | Industrialisation et pilote | G0, G1, G2, G3, G5 ; G4 seulement si le pilote utilise le GPS |

| Lot | Contenu | Horizon |
|---|---|---|
| V1 | Actifs, Maintenance | H1 |
| V1B | Contrôle de gestion léger, sous condition (chapitre 26) | H1 conditionnel |
| V2 | Stocks, Opérations | H2 ; aide à la décision en H1 (§3.4) |
| V3 | Comptabilité, Audit, Contrôle de gestion complet | H2 ; aide à la décision en H1 pour la gestion (§3.4) |
| V4 | Fiscalité | H2 |

**Passer ou déplacer un gate.** C'est permis à trois conditions : aucun gate suivant du chemin ne dépend de lui, la capacité absente est affichée comme absente et jamais simulée, et la décision est écrite. Par conséquent G6 sort du chemin H1, et G4 suit la première mise en service (§38.2). G0, G1, G2, G3, G5 et G7 ne se sautent jamais.

---

# 2. Arbitrages et décisions structurantes

## 2.1 Arbitrages entre les sources et points non traités

Les sources concordent sur l'essentiel : monolithe modulaire, règles déterministes versionnées, preuve avant décision, décision humaine, absence de donnée distincte de zéro, pas d'event sourcing intégral, IA jamais autonome. Le tableau suivant tranche leurs divergences, leurs ambiguïtés et quelques points qu'elles ne traitent pas. Chaque arbitrage est une proposition que la validation du chapitre 43 rend définitive.

| ID | Sujet | Greenfield V1.1 | Documentation NextTransit | Décision retenue |
|---|---|---|---|---|
| ARB-01 | Nom du produit | DocteurFlotte | NextTransit | **NextTransit Decisional and Intelligent Plateforme**, abrégé en « NextTransit ». Décision du porteur du 19/12/2026, qui remplace le choix précédent, « DocteurFlotte ». Les mots « documentation NextTransit » ou « source NextTransit » désignent toujours les documents d'origine, pas le produit |
| ARB-02 | Premier périmètre | Noyau générique, aucun module métier dans les gates | Actifs et Maintenance d'abord | Les gates construisent le socle **en portant** la tranche Actifs + Maintenance. Un moteur sans parcours métier n'est jamais déclaré terminé |
| ARB-03 | Sens du mot « pack » | Pack pays, pack sectoriel | Pack commercial (FLEET, OPS, BOOKS…) | Trois notions séparées : **pack pays**, **pack sectoriel**, **offre commerciale**. Le **module** porte les données et le code (§6.6) |
| ARB-04 | Source de vérité | Journal d'événements et états « reconstructibles » | Tables transactionnelles, outbox | La table métier du module propriétaire fait foi. L'événement est écrit dans la même transaction (outbox). Seules les projections (jumeau, KPI, listes) sont reconstruites (§8.1) |
| ARB-05 | Nature et qualité d'une valeur | 12 statuts dans une seule liste | 4 types de nombres, fiabilité, confiance causale | Cinq axes indépendants (chapitre 7). Une seule liste mélangeait origine, qualité et validation |
| ARB-06 | État d'un actif | Jumeau numérique | `AssetStateProjection` | Une seule projection : le jumeau DT-1. Le module Actifs la présente, il ne la duplique pas |
| ARB-07 | Décision | `decision` et `control_case` | DECIDE, offre et workflow partagé | Un seul moteur de décision. DECIDE n'est qu'un nom d'offre pour ses fonctions avancées |
| ARB-08 | Contrôle de gestion | « MCE », sigle jamais développé, en H2 | Module CONTROL, avec une version légère possible tôt | Un seul module, **Contrôle de gestion**, livré en deux lots : **V1B**, sous-ensemble conditionnel en H1, puis V3, complet en H2. La définition de V1B est au chapitre 26 et nulle part ailleurs. Le sigle MCE est abandonné |
| ARB-09 | Règles fiscales et légales | Publiées par le Control Plane | Bibliothèque du module fiscal, publiée par un réviseur nommé | Un seul registre réglementaire. La plateforme publie la règle ; le client, par un réviseur nommé, décide de son **applicabilité** (§14.8) |
| ARB-10 | Obligations fiscales | — | Calendrier parfois attribué à BOOKS, parfois au module fiscal | Le module Fiscalité est seul propriétaire. La Comptabilité affiche en lecture seule |
| ARB-11 | MTTR | « MTTR calendaire » | FL-14 exclut l'attente de pièces | Deux indicateurs distincts : FL-14 (réparation hors attente de pièces) et le délai calendaire FL-06. Jamais le même nom |
| ARB-12 | Coût d'usage | Coût par unité d'usage | Coût par km | FL-09 est généralisé à l'unité d'usage de l'actif : km, heure moteur ou autre. Indispensable au BTPH |
| ARB-13 | Montants en dinars | Stockage en unités entières envisagé | Contrôles comptables à l'équilibre exact | `NUMERIC` exact **avec décimales**, devise explicite. Un arrondi au dinar entier fausserait les contrôles débit = crédit |
| ARB-14 | Saisie terrain | Formulaires mobiles | Application hors ligne d'abord | Hors ligne en H1 pour le signalement, l'inspection, le relevé et l'ordre de travail (§9.6) |
| ARB-15 | Accès externe | Prestataire enregistré sans compte | Portail invité à lien expirant | Les deux. Le prestataire exécutant reste sans accès ; le lien invité sert à une seule demande. Structure au socle, usage avec les modules qui l'exigent |
| ARB-16 | Langues | Français et arabe | Français, arabe, anglais | **Français, arabe et anglais dès H1.** Français par défaut ; l'administrateur du tenant peut choisir une autre langue par défaut. Décision du porteur du 19/12/2026 |
| ARB-17 | IA générative | Modèles locaux uniquement, H3 | Brouillons possibles plus tôt | Modèles locaux uniquement, jamais en H1, jamais de mutation d'une donnée de référence |
| ARB-18 | Niveaux de source | Modes `MANUAL_ONLY` à `TELEMETRY_FULL` | T0 manuel, T1 assisté, T2 suivi, T3 connecté | Niveaux **N0 à N3**, équivalents un pour un à T0 à T3 (§7.4). Le préfixe T est réservé aux tests comptables, qui utilisent aussi T1 à T8 |
| ARB-19 | Place d'une entité | Schéma où l'entité est rangée sous un processus | Entité liée à une organisation | La participation à un domaine ou à un processus est une **relation**. L'entité n'a qu'un rattachement de responsabilité |
| ARB-20 | Chaînage et gros volumes | Séquence et hash par tenant sur les événements | Non traité | Seuls les événements significatifs sont chaînés. Les positions et mesures brutes sont scellées par lot (§8.6) |
| ARB-21 | Secteurs | Un secteur pilote | Flotte et transport | Trois packs sectoriels en H1 : transport, logistique et BTPH. **Un seul parcours commun**, aucun code propre à un secteur. Chaque pack reste marqué « non validé par un client » jusqu'à son premier client réel |
| ARB-22 | Industrialisation | Gate 7, après les modèles physiques | Non traité | Le chemin H1 est G0, G1, G2, G3, G5, puis G7 ; G4 suit la mise en service (§38.2). Le Gate 6 ne retarde jamais le premier client |
| ARB-23 | Ancien code | Aucune réutilisation | Non traité | Fiche de reprise individuelle (§1.3), conforme à la décision du porteur |
| ARB-24 | Cabinets comptables et auditeurs | Tenant = entreprise cliente | Un comptable gère un portefeuille de dossiers clients | Un cabinet est un tenant ; chaque dossier est une organisation de ce tenant. L'accès d'un tiers au tenant d'un client passe par un partage explicite, daté et révocable. Le principe est à confirmer au Gate 0, car il touche le schéma des tenants ; le détail attend le lot V3 (O-12) |
| ARB-25 | Extension TimescaleDB | Non mentionnée | Non mentionnée | **Non retenue pour H1.** Le cœur (hypertables, `time_bucket`) est sous licence Apache 2.0. La compression en colonnes, les agrégats continus et les politiques de rétention sont sous licence Timescale (TSL), plus restrictive. H1 n'a pas besoin de ces fonctions. Aucune table n'est partitionnée au départ (ARB-76) ; le partitionnement natif PostgreSQL vient si une mesure le demande. Réexamen à partir de H2 si un test de charge montre qu'il ne suffit plus (chapitre 32) |
| ARB-26 | Test comptable T7 | — | Absent des dix instructions, défini dans la spécification v3.0 | T7 est le test de **séparation des tâches**. L'Audit l'exécute (chapitres 24 et 27) |
| ARB-27 | Ordre des modules après le premier lot | Hors périmètre | Trois ordres différents : Contrôle de gestion complet en vague 2 (spécification, handoff) ou en vague 4 (architecture) | Ordre V1 à V4 maintenu, Contrôle de gestion complet en V3, car il a besoin d'un réel comptable validé. Un client qui remplit la condition d'ouverture (§38.3) peut avancer un lot |
| ARB-28 | Durée du cycle mensuel de gestion | — | J+1 à J+5, ou J+1 à J+6 | J+1 à J+5 pour le rapport. J+6 sert seulement à la revue de marge par contrat, en V3 |
| ARB-29 | Noms d'événements | Non détaillés | Deux listes de noms | Les noms de l'annexe C font foi. Une table d'équivalence y figure |
| ARB-30 | États d'un actif | Jumeau numérique | Six états de véhicule dans une seule liste | Trois notions séparées : cycle de vie, disponibilité et **cause** (§11.6). Les six états restent lisibles à l'écran, par combinaison |
| ARB-31 | Taux de réussite d'une règle | Issue confirmée | « Action faite », corrigé ensuite par l'architecture | Deux mesures : FL-24, part suivie d'une action, et la **précision vérifiée**, calculée sur les seules alertes dont l'issue est établie (§14.12) |
| ARB-32 | Siège et rôle | Rôles | Quatre types de sièges | Le siège est un droit **commercial**, le rôle un droit **d'accès**. Aucun contrôle de sécurité ne lit le siège (§31.9) |
| ARB-33 | Tests T1 à T8 en Comptabilité et en Audit | — | Présents dans les deux modules | Une seule bibliothèque. Chaque exécution garde son contexte, son instantané, son réviseur et sa conclusion. Un résultat de test n'est jamais une conclusion d'audit |
| ARB-34 | Mesure saisie à la main au-delà d'une limite | — | Peut passer pour une surveillance en continu | Règle de **limite d'inspection**, classe P0, dès H1. Le mot « condition » est réservé aux règles P1 sur source N3 |
| ARB-35 | Abonnements | Non traité | 21 abonnements (7 profils, 3 niveaux) | Catalogue **candidat**, non repris comme structure du code. H1 ne construit que le profil du pilote (§37.6) |
| ARB-36 | Règles fiscales recensées | Registre vide | 30 règles candidates, avec montants de sources secondaires | Sujets listés en annexe M, **sans montant ni date**. Aucune n'est active |
| ARB-37 | Priorités du premier produit | Socle générique | Parcours parc et maintenance, coûts si disponibles | Les 18 exigences du handoff sont reprises en annexe N et rattachées aux gates |

## 2.2 Décisions structurantes

Ces points ne sont pas des divergences entre sources. Ce sont des définitions que le développeur devrait inventer si le document ne les fixait pas. Comme les précédents, la signature du chapitre 43 les rend définitifs.

| ID | Sujet | Décision retenue | Où |
|---|---|---|---|
| ARB-38 | FL-01, FL-02 : journée partielle | Calcul en heures sur le calendrier du client, affichage en jours | §16.4 |
| ARB-39 | FL-03, FL-04 : préavis et tolérance | Deux paramètres distincts par plan | §16.4 |
| ARB-40 | FL-09, FL-10 : engins | Variante par heure moteur, jamais mélangée au kilométrage | §16.4 |
| ARB-41 | FL-14 : début de réparation | Passage de l'ordre à « En cours » | §16.4 |
| ARB-42 | FL-22 : comparaison à la classe | Pas de résultat sans seuil ni effectif minimal réglés | §16.4 |
| ARB-43 | FL-24 : nom | « Part d'alertes suivies d'une action », partout | §16.4 |
| ARB-44 | CT-05, CT-06 : écarts de signes opposés | Sommes de valeurs absolues | §16.4 |
| ARB-45 | CT-11, CT-19, CT-20 | CT-11 par ligne ; CT-19 et CT-20 en sont les agrégats | §16.4 |
| ARB-46 | CT-17 : signe | Enveloppe approuvée − (engagé + consommé) | §16.4 |
| ARB-47 | MT-01 et FL-07 | FL-07 fait foi ; MT-01 n'est pas calculé à part | §16.4 |
| ARB-48 | INV-02 et FL-17 | Deux périmètres nommés | §16.4 |
| ARB-49 | OPS-14 et CT-08 | CT-08 fait foi | §16.4 |
| ARB-50 | BK-09 et TX-02 | TX-02 fait foi | §16.4 |
| ARB-51 | Source de TX-01 à TX-04 et TX-07 | Calendrier du module Fiscalité | §16.4 |
| ARB-52 | Flespi | Essais et secours ; activation réglée par l'administrateur SaaS. Décision du porteur du 19/12/2026 | §10.9 |
| ARB-53 | Confiance causale | Échelle à quatre niveaux, attribuée par une personne, avec péremption | §7.5 |
| ARB-54 | Changement de niveau de source | Aucun effet sur les évaluations passées | §7.4 |
| ARB-55 | Sixième alerte critique | Tri demandé, délai et escalade maintenus | §14.11 |
| ARB-56 | Saisie manuelle unique | Trois corroborations dénombrables | §7.5 |
| ARB-57 | Seuils par défaut | Inventaire unique ; aucun effet silencieux | Annexe P |
| ARB-58 | Débit du chaînage | Cible par tenant à mesurer avant la sortie de G1 | §8.6 |

## 2.3 Décisions prises pendant la construction (édition 8)

Ces décisions datent du 20 au 23/12/2026. « Porteur » : demandée ou acceptée par lui. « Fusion » : choix de l'équipe, livré par une demande de fusion que le porteur a acceptée ; la personne citée le confirme encore. Le détail et les preuves sont dans les fiches de `docs/missions/` et dans `docs/gate-0/GATE_0_DOSSIER_DE_SUIVI.md`.

| ID | Sujet | Décision retenue | Où | Accord |
|---|---|---|---|---|
| ARB-59 | Périmètre de H1 | Aide à la décision dans tous les domaines, à partir de fichiers ou de saisies. Les versions complètes des modules gardent leurs lots V1B à V4 | §3.4, §19.1 | Porteur, 22/12/2026 |
| ARB-60 | Objet d'un dossier de décision | Un actif, un lieu ou un contrat. L'anomalie d'origine est facultative. Les données d'entrée sont figées avec leur empreinte | §14.9 | Fusion ; contrat confirmé par Akram et Redha le 23/12/2026, le reste à confirmer |
| ARB-61 | Solidité de la décision | Troisième notion, choisie et motivée par une personne, plafonnée par la fiabilité de la preuve, jamais calculée | §7.5 | Porteur, 22/12/2026 ; niveaux : Akram |
| ARB-62 | Registre des indicateurs | Une définition versionnée par indicateur ; résultat figé avec ses lignes quand un dossier ou un rapport le cite. Code DP-01 ajouté | §16.1, annexe B | Porteur, 23/12/2026 |
| ARB-63 | Dépenses | Un seul fichier pour l'entreprise, rangé avec les Actifs. Une dépense s'annule, elle ne se modifie pas. Ce n'est pas une comptabilité | §16.5 | Porteur, 22/12/2026 ; tables : Redha, rôles : Akram |
| ARB-64 | Contrats, chantiers et tiers | Contrat et chantier sont le même objet. Module commun `commercial`. Une dépense rejoint sa fiche par le code du contrat | §19.1, §19.5 | Akram et Redha, 23/12/2026 |
| ARB-65 | Coût des jours d'arrêt | Neuf étapes déduites des historiques. Seul le temps non planifié est chiffré, au coût saisi par le client | §16.5 | Fusion ; Akram et Redha |
| ARB-66 | Fin du suivi d'un actif | À la fin du jour de sortie dit par le client ; jour inconnu : à l'heure de l'enregistrement | §11.6 | Porteur, 23/12/2026 |
| ARB-67 | Temps des techniciens | Lu par l'atelier et l'administrateur du client seulement, par une permission séparée | §29.7 | Porteur, 23/12/2026 |
| ARB-68 | Lieu fermé | Il reste lisible par ceux qui en ont le droit et ne se modifie plus | §6.7 | Porteur, 20/12/2026 |
| ARB-69 | Suivi par conducteur | Permis pour le carburant, puis la conduite, mais livré éteint et sous conditions. Jamais de note globale | §29.7 | Porteur, 22/12/2026 ; régime : juriste |
| ARB-70 | Pneus, chenilles et pièces mesurées | Suivis un par un. Tendance d'usure par mesures manuelles, en fourchette, dès H1 | §17.10 | Porteur, 22/12/2026 ; règles : Akram |
| ARB-71 | Règles du moteur | Neuf règles croisées s'ajoutent aux règles CAE et à celles de l'annexe J rattachées à V1 | Annexe H | Porteur, 22/12/2026 ; gravités et délais : Akram |
| ARB-72 | Qualité des alertes et des prédictions | Les pannes manquées et l'usure annoncée se mesurent, en plus des fausses alertes | §14.12 | Porteur, 23/12/2026 |
| ARB-73 | Cartes et distances | Valhalla calcule, MapLibre affiche, sur notre serveur. Un essai mesuré passe avant le code | §32.9 | Porteur, 23/12/2026 ; licence : Redha |
| ARB-74 | Application du chauffeur | Application web installable d'abord, la même dans une enveloppe Android ensuite. Aucune position | §9.11 | Porteur, 23/12/2026 ; compte sans e-mail : Redha |
| ARB-75 | Passeport de l'équipement | Historique vérifiable par un tiers, par code QR. Il prouve que l'historique n'a pas changé après la saisie, pas que la saisie était vraie | §20 | PROPOSÉ ; accès externe : Redha |
| ARB-76 | Tables partitionnées | Aucune en H1 : PostgreSQL y interdit la contrainte qui protège les clés entre tables d'un client. À revoir avec un volume mesuré, avant G4 | §8.5 | Fusion ; Redha |
| ARB-77 | Original d'un fichier importé | Gardé dans le lot d'import, immuable, avec son empreinte, tant que le stockage des fichiers n'est pas choisi (ADR-009) | §9.7 | Fusion ; Redha |

---

# 3. Vision, positionnement et horizons

## 3.1 Positionnement

NextTransit permet à une entreprise de centraliser ses données, de représenter ses activités, de contrôler ses opérations, d'appliquer ses règles et procédures, de respecter ses obligations, de prendre des décisions traçables et de mesurer leurs résultats.

Le produit n'est pas limité aux flottes, à la GMAO, à la logistique ou au BTPH. Il s'adapte par un noyau sémantique commun, des packs pays et sectoriels, des workflows configurables et des règles versionnées. Il ne prétend pas pour autant couvrir tous les secteurs dès le départ : le premier secteur pilote prouve le fonctionnement de bout en bout sans enfermer le modèle de données.

**Promesse centrale :** transformer des données dispersées en informations qualifiées, des informations en preuves, les preuves en décisions gouvernées, les décisions en actions, et les actions en résultats mesurés.

## 3.2 Formulation officielle

> NextTransit Decisional and Intelligent Plateforme est une plateforme d'intelligence opérationnelle et décisionnelle multi-activité, gouvernée par les données, les preuves, les règles, les procédures et la responsabilité humaine. Son premier cadre de conformité est l'Algérie ; son architecture permet l'extension par juridiction, sans branche de code propre à un client.

## 3.3 Horizons

| Horizon | Contenu | Condition d'entrée |
|---|---|---|
| **H1 — Noyau d'intelligence opérationnelle** | Socle multi-tenant ; import et saisie hors ligne ; preuves, règles, dossiers, décisions, actions, résultats ; modules Actifs et Maintenance ; jumeau DT-0 et DT-1 ; salles de contrôle ; KPI du lot V1 ; aide à la décision dans tous les domaines de l'entreprise (§3.4) ; pack pays Algérie ; trois packs sectoriels ; portabilité. Traccar, activable par client, suit la première mise en service | Validation de ce document |
| **H1 conditionnel — Lot V1B** | Contrôle de gestion léger, tel que défini au chapitre 26 | Condition d'ouverture de V1B (chapitre 26, O-11) |
| **H2 — Entreprise connectée** | Versions complètes des Stocks et des Opérations ; Comptabilité, Audit, Fiscalité ; Contrôle de gestion complet ; connecteurs ERP, TMS, GMAO ; capteurs CAN, OBD, J1939 ; modèles M1 à M6 calibrés ; nouveaux packs | Valeur H1 prouvée chez un client |
| **H3 — Plateforme agentique gouvernée** | Agent analyste (lecture seule), agent de préparation de décision (ne signe rien), agent de veille réglementaire (ne publie rien) ; simulation avancée ; signaux externes | Dossier de conception, de sécurité et d'évaluation |

## 3.4 Aide à la décision par domaine, dès H1

Chaque domaine montre ses faits, leur coût, trois règles au plus et un dossier de décision. Il part de fichiers importés ou de saisies, sans boîtier. Il est assez complet pour décider ; il ne remplace ni le logiciel de comptabilité, ni celui du magasin.

| Domaine | Ce que le client voit | Décision aidée | Limite en H1 |
|---|---|---|---|
| **Clients, contrats et chantiers** | Recettes, dépenses rattachées, marge observée, factures en retard, contrats qui expirent | Renégocier, relancer, arrêter | Une dépense commune n'est pas répartie ; elle s'affiche à côté de la marge |
| **Opérations** | Missions ou rotations en retard, retours à vide, travail non facturé, distance prévue | Réaffecter, regrouper, refuser | Aucun calcul de tournée, aucune heure d'arrivée prédite, aucune performance individuelle |
| **Achats et fournisseurs** | Prix qui monte, livraison en retard, facture sans réception | Changer, négocier, grouper | Aucune commande envoyée |
| **Stocks** | Rupture probable, article qui dort, sortie sans ordre de travail | Commander, transférer, solder | Aucune réservation ; une fourchette, ou « données insuffisantes » |
| **Budget** | Dépensé et engagé, comparés au budget de chaque poste | Autoriser, reporter, réaffecter | La décomposition des écarts reste au lot V1B (O-11) |
| **Trésorerie** | Semaines où les paiements prévus dépassent les encaissements prévus | Avancer une relance, décaler un achat | Une fourchette ; une charge fixe non renseignée est signalée |
| **Obligations de l'entreprise** | Assurances, licences, cautions et déclarations à échéance | Qui s'en occupe, avant quelle date | Aucun montant calculé, aucun avis juridique |
| **Équipements** | Arrêts, dépenses, entretien, pneus, gasoil | Réparer, reporter, remplacer | Chapitres 20 et 21 |

- **Le contrat ou le chantier relie les domaines.** Une dépense, une mission, une facture ou un arrêt s'y rattache quand le client le sait. Sans ce lien, le produit serait une suite de tableaux.
- **Chaque domaine marche seul.** Un domaine sans donnée affiche « non renseigné » et n'entre dans aucun calcul.
- **Les droits sont séparés par domaine.** Un magasinier ne voit ni la trésorerie, ni les marges.
- **Une règle de domaine ne se code pas** avant l'accord d'Akram dans la fiche de sa mission.
- L'ordre des missions vit dans `docs/gate-0/PLAN_DE_DEVELOPPEMENT.md`, pas dans ce document.

## 3.5 Ce qui nous distingue

Parc, entretiens, dépenses, stocks et coût par chantier existent déjà ailleurs, y compris chez des éditeurs algériens. Aucune de nos fonctions n'est unique prise seule. Notre différence est la **chaîne complète, sans boîtier** :

`un fait contradictoire signalé avec ses preuves → des choix chiffrés, dont « reporter » et « ne rien faire » → une décision signée → le résultat réel comparé à ce qui était prévu`

Aucun texte commercial n'écrit « seuls en Algérie » : les produits concurrents ont été lus, pas essayés (23/12/2026).

---

# 4. Principes directeurs et politique sans logiciel payant

## 4.1 Principes non négociables

1. **Noyau indépendant du secteur** : aucune entité centrale n'est supposée être un véhicule.
2. **Isolation des clients par construction** : base, API, fichiers, recherche, cache, files, exports et rapports.
3. **Autonomie du client dans les limites légales** : il définit structures, procédures, rôles et seuils.
4. **Réglementation sourcée, datée, versionnée**, validée par une personne compétente.
5. **Télématique optionnelle** : les fonctions essentielles restent complètes sans appareil connecté.
6. **Traccar auto-hébergé** : aucun service GPS managé ou payant n'est requis.
7. **Preuve avant décision** : chaque décision conserve données, preuves, versions, motifs et acteurs.
8. **Responsabilité humaine** : sécurité, droit, fiscalité, conclusion d'audit, écriture comptable et décision financière importante restent humaines.
9. **Pas de fausse précision** : pas de score sain par défaut, pas d'économie fictive, pas de diagnostic sans données.
10. **Pas de version propre à un client** : configuration, packs et extensions typées uniquement.
11. **Reproductibilité** : toute décision passée reste explicable avec ses versions exactes.
12. **Un seul propriétaire par donnée modifiable** : les autres modules la référencent, sans copie éditable.
13. **Monolithe modulaire d'abord** : extraction d'un service seulement sur mesure.
14. **Open source et auto-hébergement d'abord.**
15. **Livraison progressive** par gates et preuves d'acceptation.
16. **L'écart n'accuse personne** : un KPI défavorable ne prouve ni faute, ni négligence, ni fraude. Pas de classement individuel des conducteurs ou des techniciens.
17. **Un nombre, une définition** : le même indicateur a la même valeur à l'écran, dans le rapport et dans l'export. Un désaccord est un défaut, pas une différence de présentation.
18. **Le terrain d'abord** : le conducteur, le technicien et le magasinier atteignent l'action principale en trois gestes, sans réseau.
19. **S'abstenir est une réponse valable** : avec une fiabilité basse, le système propose d'inspecter ou de ne pas conclure, et dit quelle donnée manque.
20. **Verrouillé mais visible** : une fonction non comprise dans l'offre est montrée avec ce qui l'ouvre. Une anomalie critique, un document légal échu ou un import en échec ne sont jamais verrouillés.
21. **Les données fictives sont marquées** : un jeu de démonstration porte une mention permanente et ne sert jamais de référence commerciale.

## 4.2 Politique sans logiciel payant

Sont interdits comme dépendances du produit : licence commerciale obligatoire ; édition Enterprise ou Pro nécessaire à une fonction essentielle ; SaaS tiers, API payantes et IA facturée à l'usage ; moteur de règles ou de workflow sous licence commerciale ; cartographie, géocodage, routage, stockage ou notifications facturés à la requête ; offre cloud gérée obligatoire.

Les serveurs, l'hébergement, la connectivité, le matériel, le personnel et les expertises juridiques, comptables et fiscales sont des coûts réels à budgéter.

Chaque dépendance passe par le registre de l'annexe F : licence exacte, version, provenance, obligations, vulnérabilités, plan de remplacement. Toute incertitude de licence bloque l'approbation.

---

# PARTIE II — PLATEFORME COMMUNE

# 5. Architecture globale et services partagés

## 5.1 Plans fonctionnels

| Plan | Responsabilité | Exemples |
|---|---|---|
| SaaS Control Plane | Gouvernance du fournisseur | Tenants, activation de packs, releases, quotas techniques, état des services, accès support temporaire |
| Tenant Workspace Plane | Exploitation de chaque entreprise | Organisations, utilisateurs, procédures, données, opérations, décisions et rapports |
| Domain & Semantic Core | Modèle métier commun | Entités, relations, processus, taxonomies, mesures, documents et états |
| Data & Integration Plane | Entrée et échange de données | Import, API, webhooks, fichiers, Traccar, IoT, ERP et saisies |
| Evidence & Event Plane | Traçabilité | Event log, preuves, provenance, audit, historique des corrections |
| Decision & Governance Plane | Contrôle et autorisation | Registres de règles, politiques, calculs, modèles, décisions et workflows |
| Digital Twin Plane | Représentation de l'état | Twin d'actifs, sites, processus, relations et événements temporels |
| Control Room Plane | Supervision et action | Files de travail, exceptions, opérations, passations, escalades, cartes et KPI |
| Intelligence Plane | Analytique avancée | Modèles physiques, statistiques, IA locale et agents gouvernés |

## 5.2 Control Plane et Tenant Plane

Le **SaaS Control Plane** gère le fonctionnement du produit : création et suspension des tenants, activation des packs, publication des règles globales, état des connecteurs, capacité, versions, sécurité et exploitation.

Le **Tenant Plane** contient les données et procédures de l'entreprise. Un administrateur SaaS ne dispose pas par défaut d'un accès permanent aux données métier détaillées. Un support exceptionnel exige une demande justifiée, une autorisation, un périmètre, une durée, une trace complète et une révocation automatique.

Les utilisateurs de contrôle SaaS et les utilisateurs métier tenant sont deux populations distinctes. Le modèle d'identité doit permettre qu'une même personne ait plusieurs appartenances tenant, sans rattacher l'identité globale à un tenant unique.

## 5.3 Architecture d'exécution

Démarrer par un **monolithe modulaire** TypeScript, structuré en bounded contexts, avec API interne, événements versionnés, outbox et workers séparés par rôle d'exécution. Les frontières sont protégées par des règles d'import et des tests d'architecture en CI.

Les sous-projets les plus risqués sont traités séparément :

- `decision-engine` ;
- `workflow-engine` ;
- `data-ingestion` ;
- `digital-twin` ;
- `telemetry-adapter` ;
- `model-runtime`.

Ils peuvent initialement être des packages et processus du même monorepo, pas obligatoirement des microservices.

## 5.4 Schéma logique

```text
                 UTILISATEURS / SYSTEMES / CAPTEURS
                                  |
                             API / IAM
                                  |
              +-------------------+-------------------+
              |                                       |
       SAAS CONTROL PLANE                       TENANT PLANE
              |                                       |
              +--------------- CONFIG ----------------+
                                  |
                      DOMAIN & SEMANTIC CORE
                                  |
                      DATA / INTEGRATION PLANE
                                  |
                  EVENT LOG + EVIDENCE + AUDIT
                                  |
      +-------------+-------------+-------------+-------------+
      |             |             |             |             |
  RULE REGISTRY  POLICY       CALCULATION    MODEL       WORKFLOW
                 ENGINE        ENGINE       REGISTRY     ENGINE
      |             |             |             |             |
      +-------------+-------------+-------------+-------------+
                                  |
                           DECISION ENGINE
                                  |
                      CASE / DECISION / ACTION
                                  |
                           DIGITAL TWIN
                                  |
                            CONTROL ROOM
                                  |
                        OUTCOME / LEARNING
```

Le diagramme est logique. Il n'impose pas huit services déployés séparément.

## 5.5 Test des frontières de modules

Chaque module possède une API publique interne et ses schémas d'événements. L'import direct des tables privées ou des services internes d'un autre module est interdit. La CI exécute un contrôle d'architecture (par exemple dependency-cruiser ou équivalent libre) et bloque les dépendances circulaires ou les imports non autorisés.

## 5.6 Services partagés, construits une seule fois

Aucun module ne reconstruit localement l'un de ces services.

| Service | Ce qu'il fournit | Horizon |
|---|---|---|
| Identité, tenant, portée | Isolation, arbre d'organisation, rôle × nœud, sessions, liens invités | H1 |
| Données de référence | Entités juridiques, nœuds, personnes, actifs, fournisseurs, articles, contrats, unités, devises, calendriers | H1 |
| Import et qualité | CSV, XLSX, JSON ; archive brute ; mapping ; fraîcheur ; plausibilité ; lignage | H1 |
| Événements et outbox | Enveloppe versionnée, publication, consommateurs idempotents, reprise, dead letter, rejeu | H1 |
| Workflow et tâches | Affectations, échéances, horloges, escalades, commentaires, preuves | H1 |
| Registre et calcul des KPI | Formules versionnées, exécutions, dimensions, agrégation, provenance | H1 |
| Règles et alertes | Règles versionnées, propriétaire, délai, issue de clôture, revue | H1 |
| Moteur de décision | Options, droits, approbation, action, résultat attendu, revue | H1 |
| Écarts et explications | Décomposition, faits contre hypothèses, contrôlabilité | Lot V1B sous condition, puis V3 |
| Documents et preuves | Empreinte, métadonnées, lien, classification, rétention, droits, version | H1 |
| Collaboration et notifications | Commentaires contextuels, mentions, in-app, e-mail, préférences | H1 |
| Rapports | Vues par rôle, rapports planifiés, approbation, export, empreinte d'archive | H1 léger |
| Audit et observabilité | Historique append-only, séparation des tâches, journaux d'accès, sauvegardes | H1 |
| Registre des modèles | Version, évaluation, dérive, abstention, retour arrière | SOCLE, actif en H2 |

**Ce qu'un service partagé ne possède jamais.** Il fournit la mécanique ; le module garde le sens métier. Le service d'alertes ne possède ni l'anomalie ni le constat d'audit. Le registre des KPI exécute une formule, mais son propriétaire métier l'approuve. Le service de rapports ne modifie aucune valeur. Le journal technique ne remplace pas les tables métier.

**Ne pas surconstruire.** H1 se limite à un petit ensemble de formules approuvées, sans constructeur générique de formules ; à des alertes avec propriétaire, délai et issue, sans échelle d'escalade complexe ; à l'export du rapport mensuel du pilote. La diffusion multi-canal, les statistiques par règle autres que celles du §14.12 et les scénarios viennent ensuite.

## 5.7 Frontières entre modules

- Commande pour demander un changement d'état ; événement pour annoncer un fait accompli.
- Un module lit un autre module par son API ou par un modèle de lecture, jamais par ses tables privées.
- Une correction se fait dans le module propriétaire, jamais dans la copie de lecture.
- Quand une action dépend d'un autre module, l'écran affiche « en attente », jamais une confirmation prématurée.
- Toute référence entre modules utilise un identifiant opaque et stable, et garde `origin_module` et `origin_record_id`. La référence lisible (par exemple un numéro d'ordre) sert à l'affichage, jamais de clé.

**Contrats de référence entre modules**

| Appel | Commande ou requête | Comportement du propriétaire |
|---|---|---|
| Maintenance → Actifs | `GetAsset`, `PublishAssetStatusEvent` | Les Actifs vérifient et enregistrent l'événement ; l'état affiché est dérivé |
| Maintenance → Stocks | `RequestParts` (ordre, article, quantité, date voulue) | Les Stocks créent la réservation ou la rupture |
| Stocks → Maintenance | `PublishPartIssued` | L'ordre de travail lie la consommation, sans toucher au solde |
| Comptabilité → Contrôle de gestion | `PublishActualSnapshot` (période, entité, version de mapping) | Seul un réel publié et mappé entre dans un calcul d'écart |
| Fiscalité → Comptabilité | `PublishObligation` | Affichage en lecture ; aucune échéance recalculée |
| Module → Tâches | `CreateAction` | La tâche est partagée, le dossier d'origine reste au module |
| Module → Alertes | `RaiseAlert` | Création ou regroupement, puis suivi du cycle de vie |
| Module → Décision | `OpenDecisionCase` | Un seul dossier, relié à l'enregistrement d'origine |

**Conventions d'API.** Clé d'idempotence sur toute écriture ; version attendue pour détecter une modification concurrente ; dates en UTC avec fuseau d'affichage ; unité et devise toujours explicites ; pagination ; API versionnée ; erreur lisible et traduisible.

## 5.8 Huit mécanismes universels

Exigence d'architecture du porteur (22/12/2026). Aucun ne dépend de la flotte ou de la maintenance : un nouveau domaine s'y branche sans refaire l'architecture.

`registre des indicateurs · preuves · règles · corrélation · dossiers · décisions · actions · résultats et apprentissage`

À chaque livraison d'un mécanisme, quatre vérifications :

1. un essai le fait marcher sur un enregistrement qui n'est pas un équipement, par exemple un contrat ;
2. aucun équipement, anomalie ou ordre de travail n'est obligatoire dans ses tables ;
3. le contrôle des frontières refuse qu'il importe le code d'un module métier ;
4. aucun mot de la flotte dans ses noms de tables et de champs, sauf dans un lien facultatif vers un module.

**La corrélation passe par des règles écrites** et affichées (même contrat, site ou équipement, même période). Une corrélation statistique demande beaucoup d'historique et peut inventer des liens : elle attend la mise en service.

---

# 6. Modèle universel multi-tenant et sémantique métier

## 6.1 Hiérarchie de référence

Le modèle doit représenter au minimum :

- rattachement : `Tenant → Organization → Business Unit / Site → Operational Entity` ;
- cadre métier : `Domain → Process`, relié aux entités par des relations datées ;
- vie de l'entité : `Event → Evidence → Signal → Case → Decision → Action → Outcome`.

Un actif a donc un seul rattachement de responsabilité, mais peut participer à plusieurs domaines ou processus (ARB-19).

Une organisation peut posséder plusieurs entités juridiques, directions, unités, sites, activités, centres de responsabilité et processus.

## 6.2 Operational Entity

`operational_entity` est l'identité stable commune d'un objet suivi, contrôlé ou impliqué dans une décision. Exemples : véhicule, engin, machine, ligne de production, site, contrat, commande, lot, expédition, intervention, dossier ou processus.

La table commune ne remplace pas les modèles typés. Chaque domaine conserve ses tables spécialisées (`asset`, `vehicle`, `machine`, `shipment`, `contract`, `work_order`, etc.) avec de vraies clés étrangères et contraintes d'intégrité.

L'identifiant d'un dossier de contrôle doit viser une `operational_entity`, pas obligatoirement un `asset_id`. En H1, le premier type peuplé peut être `ASSET`, mais la structure n'exclut pas les processus, contrats et autres entités futures.

## 6.3 Ontologie légère et taxonomies gouvernées

Le produit maintient un vocabulaire contrôlé :

- `entity_type` et `relation_type` ;
- domaines, processus, événements et états ;
- unités physiques, monnaies et calendriers ;
- types de documents et de mesures ;
- nomenclatures sectorielles ;
- systèmes, composants et sous-composants ;
- catégories de coûts, risques, contrôles et décisions.

L'objectif est un modèle sémantique suffisamment structuré pour que les règles puissent fonctionner entre activités, sans imposer une ontologie académique lourde ou un EAV global.

Les attributs additionnels sont autorisés uniquement avec un schéma explicite : type, unité, validation, version et champ obligatoire ou facultatif. Un JSONB générique ne remplace jamais les colonnes critiques ni les relations typées.

## 6.4 Packs de configuration composables

Dans tout le document, **« pack » veut dire pack de configuration**. Il en existe deux sortes, et l'offre commerciale n'en est pas une (§6.6) :

| Contenu | Pack pays (exemple : `DZ`) | Pack sectoriel (exemple : BTPH) |
|---|---|---|
| Calendrier, devise, formats | Oui | Non |
| Libellés du pack en français, arabe et anglais | Oui | Oui |
| Langue par défaut | Non : réglée par le client (§31.3) | Non |
| Registre réglementaire et documents légaux | Oui | Seulement les règles propres au secteur, sourcées de la même façon |
| Vocabulaire, classes d'actifs, unités | Non | Oui |
| États, workflows modèles, formulaires | Non | Oui |
| Règles proposées, KPI, seuils de départ | Calendrier et échéances légales | Exploitation et maintenance |
| Tests | Oui | Oui |

Un tenant peut activer plusieurs packs : pays + plusieurs secteurs + templates de procédure. Par exemple, une même entreprise peut activer transport, logistique et BTPH au sein d'une seule organisation et d'un même tenant.

La configuration sectorielle initiale peut guider l'onboarding, mais le modèle doit permettre l'activation future d'autres packs sans créer une nouvelle organisation artificielle.

Un pack ne contient ni code applicatif, ni droit d'accès. Les données propres au tenant restent dans le Tenant Plane.

## 6.5 Pas de forks tenant

Une personnalisation client est enregistrée dans des configurations et extensions compatibles, soumises au schéma et à la gouvernance. Aucun tenant ne possède une branche de code applicatif spécifique.

## 6.6 Pack, module, offre : trois notions séparées

| Notion | Contrôle | Exemple | Ne contrôle pas |
|---|---|---|---|
| **Module** | La propriété des données et les frontières du code | Maintenance | Le prix |
| **Pack pays ou sectoriel** | Vocabulaire, règles, documents, KPI et workflows proposés | `DZ`, BTPH | Le code applicatif |
| **Offre commerciale** | Les droits d'accès et la profondeur de fonction | Standard, Pro, Max | La propriété des données |

Une offre peut afficher en lecture seule un KPI appartenant à un autre module. Elle ne crée jamais une seconde source de données. Correspondance avec les offres NextTransit :

| Offre source | Modules concernés |
|---|---|
| FLEET | Actifs, Maintenance, vues pièces des Stocks |
| OPS | Opérations, vues Stocks et fournisseurs |
| CONTROL | Contrôle de gestion |
| BOOKS | Comptabilité |
| TAX | Fiscalité |
| AUDIT | Audit |
| DECIDE | Fonctions avancées du moteur de décision partagé |
| SIGHT | Signaux externes, extension future |

Les noms commerciaux définitifs, les prix et le contenu de chaque offre sont ouverts (O-14). Les niveaux Standard (voir), Pro (conduire une routine) et Max (étendre à plusieurs sites ou entités) cités dans les annexes viennent de la source et restent à confirmer. Un niveau ajoute des fonctions et des données ; il ne change jamais le comportement d'un écran existant. Profils et abonnements candidats : §37.6.

## 6.7 Arbre d'organisation et portée

Arbre type d'une entreprise d'exploitation : entité juridique → région ou agence → dépôt ou site → parc ou équipe → actif ou mission. Chaque requête, API, job, pièce jointe, export et rapport est filtré côté serveur par le couple **rôle × nœud**. Masquer un bouton n'est pas une autorisation.

**Lieu fermé (ARB-68).** Un dépôt, un chantier ou toute autre partie fermée de l'organisation reste lisible par ceux qui y ont un droit de lecture. Il ne se modifie plus.

---

# 7. Sémantique des valeurs : nature, qualité, confiance

Toute valeur affichée, calculée ou exportée porte les axes qui la concernent. Ces axes sont **indépendants** : une valeur calculée peut être périmée, une valeur observée peut être peu fiable.

## 7.1 Axe 1 — Nature

| Code | Signification | Équivalent NextTransit | Règle d'affichage |
|---|---|---|---|
| `OBSERVED` | Mesure issue d'une source identifiée | Donnée source | Source, heure, niveau |
| `DECLARED` | Saisie ou déclaration d'une personne | Donnée source | Auteur, date |
| `DERIVED` | Calcul déterministe sur des données enregistrées | Calculated | Formule, version, entrées |
| `ESTIMATED` | Contient une hypothèse, un intervalle ou une donnée indirecte | Estimate | Hypothèses, intervalle, version |
| `PREDICTED` | Sortie d'un modèle prédictif évalué | Estimate | Modèle, erreur, domaine de validité |
| `CONFIGURED` | Budget, cible, standard, seuil, capacité ou valeur saisis par une personne habilitée | Configured | Auteur, approbateur, période, version |
| `ALLOCATED` | Coût réparti selon une clé | Allocated | Clé, version, part répartie affichée à part |
| `DESIRED` | État cible d'un jumeau | — | Jamais confondu avec l'observé |

**Règles de propagation.** Une valeur `ESTIMATED` ne devient jamais `DERIVED` en traversant une formule : le résultat prend la nature la plus faible de ses entrées. Une valeur `CONFIGURED` utilisée dans un calcul est nommée dans le résultat. Les parts observée et répartie d'un coût restent séparées jusqu'à l'affichage final.

## 7.2 Axe 2 — Disponibilité et qualité

`VALID`, `STALE`, `OUT_OF_RANGE`, `INCONSISTENT`, `UNVERIFIED`, `QUARANTINED`, `MISSING`, `INSUFFICIENT_DATA`, `NOT_AVAILABLE`.

**Règle absolue :** une valeur manquante ne devient jamais zéro, 100 %, « conforme », « sain », « confirmé » ou une probabilité inventée. Une source périmée n'est jamais affichée comme normale.

## 7.3 Axe 3 — Statut de validation d'une règle, d'un paramètre ou d'un modèle

`HYPOTHESIS` (paramètre de travail), `PROPOSED`, `SHADOW` (exécuté sans effet), `TENANT_APPROVED`, `LEGAL_VERIFIED` (rattaché à une source officielle et validé), `REVIEW_REQUIRED` (conflit ou ambiguïté à traiter par une personne).

## 7.4 Axe 4 — Niveau de source

Le niveau se règle **par actif** et par source de données, pas pour tout le client.

| Niveau | Source NextTransit | Comment la donnée arrive | Fraîcheur habituelle | Ce qu'il permet | Mode de connexion |
|---|---|---|---|---|---|
| **N0** | T0 manuel | Compteur saisi sur téléphone, code QR sur l'actif, hors ligne possible | Jours à semaines | Préventif par échéance, risque tiré de l'historique | `MANUAL_ONLY` |
| **N1** | T1 assisté | Compteur relevé au plein ou à l'inspection, fichiers importés (carburant, atelier) | Jour à semaine | Échéances plus justes, consommation, pannes répétées | `FILE_IMPORT_ONLY` |
| **N2** | T2 suivi | Boîtier GPS ou plateforme de flotte : position, contact, vitesse, compteur, heures moteur | Minutes | Échéances sur usage réel, utilisation, trajets | `GPS_CONNECTED` |
| **N3** | T3 connecté | CAN, OBD ou télématique constructeur : codes défaut, température, pression, batterie | Secondes à minutes | Règles P1, puis modèles évalués | `TELEMETRY_PARTIAL`, `TELEMETRY_FULL` |

`TELEMETRY_DEGRADED` et `TELEMETRY_UNAVAILABLE` décrivent la **santé** du flux, pas son niveau.

- **Un seul modèle de relevé.** Une saisie N0 et une mesure N3 sont le même objet : métrique, valeur, heure, source, qualité. Les règles regardent la fraîcheur et la confiance, pas l'origine.
- **Changer de niveau sans rien refaire.** Poser un boîtier fait passer l'actif de N1 à N2. Ses plans, son historique et ses ordres restent.
- **Compteur périmé (HYPOTHÈSE, SD-01) :** après 7 jours en N0 et N1, après 24 heures en N2 et N3. Pour les autres sources, la limite est fixée à leur enregistrement.
- **Le bon niveau au bon actif.** Les actifs critiques, coûteux ou très utilisés passent en N3 d'abord. Les autres restent en N0 ou N1 sans perdre les fonctions essentielles.

**Effet d'un changement de niveau (ARB-54).** Un changement de niveau est un événement daté. Il ne modifie aucune évaluation passée ; les évaluations suivantes utilisent le nouveau seuil. La règle vaut aussi pour un retour en arrière, par exemple de N2 à N1 après une panne de boîtier.

| Objet existant | Ce qui se passe |
|---|---|
| Évaluation de règle enregistrée | Elle garde sa version, son seuil et son niveau. Elle n'est jamais rejouée |
| Alerte déjà ouverte | Elle reste ouverte avec le seuil qui l'a levée. L'évaluation suivante la met à jour ou permet sa clôture selon le §14.12 |
| KPI d'une période publiée | Figé |
| KPI de la période en cours | Chaque relevé est jugé avec le niveau et le seuil en vigueur à sa date |
| Recalcul voulu | Événement de correction explicite, avec motif et auteur, qui crée une nouvelle évaluation à côté de l'ancienne |

## 7.5 Axe 5 — Fiabilité et causalité

- **Fiabilité de la preuve (DQ-05)** : haute, moyenne, basse. Elle mesure la qualité des données, pas la confiance d'un modèle.

| Fiabilité | Quand elle s'applique | Ce que la plateforme peut proposer |
|---|---|---|
| **Haute** | Donnée fraîche, et deux sources concordantes ou une source N2 ou N3 | Une recommandation, preuves affichées |
| **Moyenne** | Une seule source fraîche et corroborée si elle est manuelle, ou deux sources en léger désaccord | Une recommandation plafonnée à « moyenne », avec la raison |
| **Basse** | Donnée périmée, sources en conflit, ou une seule source manuelle non corroborée | « Inspecter » ou « s'abstenir » seulement, présenté en premier |

**Saisie manuelle unique (ARB-56).** Elle est **basse** par défaut. Elle devient **moyenne** si elle est fraîche et si au moins une de ces trois conditions est vraie. Elle ne devient jamais haute par ce moyen, car il n'y a toujours qu'une source.

| Corroboration | Condition exacte |
|---|---|
| Relevé antérieur plausible | Il existe un relevé accepté du même actif, vieux de 30 jours au plus (HYPOTHÈSE, SD-02) ; la nouvelle valeur est supérieure ou égale ; la hausse quotidienne moyenne reste sous le maximum de la classe, réglé par le client |
| Photo | Prise dans l'application pendant la saisie, pas choisie dans la galerie ; horodatée par l'application ; compteur lisible. La géolocalisation n'est ni exigée ni utilisée comme preuve |
| Second acteur | Un autre compte, avec un **rôle différent**, saisit ou confirme la valeur dans les 24 heures (HYPOTHÈSE, SD-03) |

Si une personne signale la photo illisible, cette corroboration tombe et la fiabilité est réévaluée. Un conflit avec un autre relevé ramène toujours à « basse ».

**Confiance causale (ARB-53).** Elle qualifie la **cause** écrite dans un constat de réparation ou une explication d'écart. Elle est distincte de la fiabilité, qui qualifie la donnée. Elle vaut dès H1, car un ordre de travail ne se clôt pas sans cause.

| Niveau | Preuve minimale | Qui l'attribue |
|---|---|---|
| **Inconnue** | Aucune ; valeur de départ | Système |
| **Possible** | Une cause est nommée, ou une règle rapproche deux faits, sans preuve directe | Toute personne habilitée à saisir le constat. Une règle ou un modèle ne dépasse **jamais** ce niveau |
| **Étayée** | Au moins une preuve directe liée à la cause : mesure, photo de la pièce, code défaut, facture | Technicien ou responsable de budget, avec la preuve jointe |
| **Confirmée** | Niveau étayé, plus une vérification indépendante : pas de récidive au contrôle à 30 jours, ou second examen par un rôle différent | Chef d'atelier pour une réparation, contrôleur pour un écart |

- **Péremption.** Une cause « étayée » sans confirmation redevient « possible » après 90 jours (HYPOTHÈSE, SD-04). Une cause « confirmée » ne périme pas ; une récidive la rouvre en « possible ».
- **Historique.** Chaque changement de niveau est un événement daté, avec auteur et motif. L'ancien niveau reste lisible.
- **Un seul attribut.** Le niveau appartient au constat ou à l'explication. Tous les écrans, rapports et exports affichent la même valeur.

**Solidité de la décision (ARB-61).** Elle est faible, moyenne ou forte. La personne qui soumet le dossier la choisit et la motive. Trois notions restent donc séparées à l'écran :

| Notion | Ce qu'elle qualifie | Qui la donne |
|---|---|---|
| Fiabilité de la preuve | La donnée | Le système, selon le tableau ci-dessus |
| Confiance causale | La cause écrite | Une personne, avec sa preuve |
| Solidité de la décision | Le choix proposé | Une personne, avec son motif |

La solidité ne dépasse jamais la fiabilité de la preuve. Aucun pourcentage, aucun calcul automatique. Un dossier plus ancien affiche « non renseignée ».

**Contrôlabilité d'un écart.** Interne contrôlable, externe, mixte, non attribué, contesté. Elle ne vaut ni faute, ni négligence. L'écran indique quelle preuve changerait le classement.

## 7.6 Agrégation

- Un taux se calcule en sommant numérateurs et dénominateurs, puis en divisant. On ne fait pas la moyenne de pourcentages, sauf mention « non pondéré ».
- Une durée asymétrique s'affiche en médiane et 90e percentile, avec l'effectif et les exclusions.
- Un montant garde sa devise d'origine. La conversion en DZD est stockée à part, avec sa base et sa date.
- Calendrier, date de coupure, annulations et éligibilité au dénominateur sont définis pour chaque KPI.

---

# 8. Modèle de données et événements

## 8.1 Décision fondatrice : table propriétaire, outbox, projections

1. Chaque donnée métier modifiable a une **table propriétaire** dans un seul module. Cette table fait foi.
2. La commande valide les invariants, modifie la table et écrit l'événement dans l'**outbox**, dans la même transaction.
3. L'**event log** append-only conserve les faits significatifs et leur provenance.
4. Les **projections** (jumeau, KPI, listes, salle de contrôle) sont reconstruites à partir des événements et des tables propriétaires. Un test de reconstruction est obligatoire.
5. L'historique, les décisions et les preuves ne sont jamais réécrits en silence.

Le produit n'adopte pas d'event sourcing intégral.

**Enveloppe minimale d'un événement :**

| Groupe | Champs |
|---|---|
| Identité | `event_id`, `event_type`, `schema_version`, `idempotency_key` |
| Temps | `occurred_at`, `recorded_at`, `published_at` |
| Portée | `tenant_id`, `legal_entity_id` si concerné, `org_scope` |
| Objet | `source_module`, `aggregate_type`, `aggregate_id`, `aggregate_version` |
| Acteur | `actor_id` ou `system_actor`, `actor_role`, `source_channel` (web, mobile, import, API, job) |
| Enchaînement | `correlation_id`, `causation_id`, `workflow_id` si concerné |
| Provenance | `source_record_id`, niveau N0 à N3, lot d'import, preuves, qualité |
| Contenu | `payload` |

Les consommateurs sont idempotents : une double livraison ne crée ni second ordre de travail, ni second mouvement, ni seconde alerte, ni seconde écriture.

## 8.2 Portée des tables et RLS

Chaque table doit être classée explicitement comme :

- `GLOBAL_CATALOG` : catalogue système administré par NextTransit ;
- `TENANT_SCOPED` : données d'un tenant, avec `tenant_id NOT NULL` et RLS obligatoire ;
- `SHARED_VERSIONED` : pack ou règle globale versionnée, activée dans des tenants par association explicite ;
- `TECHNICAL_INTERNAL` : file ou métrique interne SaaS, sans donnée métier tenant sauf nécessité contrôlée.

Il ne faut pas ajouter `tenant_id NULL` à une table utilisateur pour distinguer les administrateurs SaaS. Les identités sont globales et les appartenances sont représentées par des tables `tenant_membership`. Les rôles de plateforme sont distincts des rôles métier tenant.

## 8.3 Inventaire logique du schéma

Le schéma complet est livré comme ERD et migrations versionnées avant le Gate 1. **Socle commun :**

| Domaine | Tables principales | Principes |
|---|---|---|
| Identité | `user_identity`, `credential`, `session`, `mfa_factor` | Identité globale, secrets hashés/chiffrés, aucune appartenance implicite |
| Tenants | `tenant`, `tenant_membership`, `tenant_plan`, `tenant_status_history` | Un utilisateur peut appartenir à plusieurs tenants. `tenant.default_locale` vaut `fr` à la création ; `tenant_membership.locale` est facultatif (§31.3) |
| Autorisations | `role`, `permission`, `role_permission`, `user_role`, `scope_grant`, `support_access_grant` | RBAC + portée organisationnelle, délégation temporaire |
| Organisation | `organization`, `business_unit`, `site`, `domain`, `process` | Hiérarchie flexible et datée |
| Sémantique | `operational_entity`, `entity_relation`, `entity_attribute`, `entity_type`, `relation_type` | Identité commune, relations historisées, attributs typés |
| Packs | `pack`, `pack_version`, `pack_activation`, `organization_pack`, `config_entry` | Version immuable après publication, activation par tenant |
| Taxonomies | `taxonomy`, `taxonomy_version`, `taxonomy_item`, `unit_definition` | Référentiels de valeurs versionnés |
| Ingestion | `source_system`, `ingestion_batch`, `source_record`, `idempotency_ledger`, `data_quality_issue` | Traçabilité de la source et anti-doublon |
| Événements | `event_log`, `event_schema_version`, `event_sequence` | Append-only, schéma versionné, partitionnement mesuré |
| Preuves | `evidence`, `evidence_link`, `evidence_verification` | Snapshot, hash, provenance, lien explicite |
| Règles | `rule_registry`, `rule_version`, `rule_evaluation`, `rule_conflict` | Versions et dates d'effet |
| Réglementation | `regulatory_source`, `regulatory_text`, `regulatory_version`, `regulatory_article`, `rule_legal_reference` | Source officielle, langue, juridiction, statut de validation |
| Politiques | `policy`, `policy_version`, `policy_assignment` | Contraintes et délégations par contexte |
| Modèles | `model_registry`, `model_version`, `model_parameter`, `model_run`, `model_validation` | M1–M6, version, calibration, couverture et incertitude |
| Workflow | `workflow_definition`, `workflow_version`, `workflow_instance`, `workflow_task`, `workflow_transition` | Version d'instance figée, transition append-only |
| Contrôle | `signal`, `correlation`, `correlation_signal`, `control_case`, `case_signal`, `case_evidence` | Dossier métier indépendant de la technologie source |
| Décision | `decision`, `decision_option`, `decision_approval`, `decision_reason` | Acteurs, entrées, version et justification |
| Action | `action`, `action_assignment`, `action_execution`, `action_cost` | Action suivie, interne ou externe |
| Résultat | `outcome`, `learning_feedback`, `value_ledger` | Effet, montant et apprentissage séparés |
| Twin | `twin_state_current`, `twin_state_history`, `twin_relation_projection` | État observé/déclaré/estimé/prédit/désiré |
| Télématique | `device`, `device_mapping`, `telemetry_inbox`, `gps_position`, `telemetry_measurement`, `telemetry_gap` | Mapping serveur et files techniques isolées |
| Documents | `document_record`, `document_version`, `document_validation`, `document_link` | Versions, métadonnées, pièces et validation |
| Control Room | `shift`, `shift_handover`, `control_room_queue`, `notification`, `contact_directory`, `operational_incident` | Poste, passation, escalade, communication |
| Privacy | `processing_register`, `processing_activity_log`, `data_subject_request`, `data_breach`, `retention_policy`, `legal_hold` | Registre et carnet automatisé par rôle juridique |
| Audit | `audit_log`, `audit_chain_checkpoint`, `support_access_log` | Trace append-only et accès privilégiés |
| Quotas | `usage_meter`, `quota_definition`, `quota_event` | Mesure et limitation sans perte silencieuse |

**Compléments nécessaires, absents de l'inventaire V1.1 :**

| Domaine | Tables principales | Principes |
|---|---|---|
| Outbox | `outbox_event`, `consumer_offset`, `dead_letter` | Même transaction que la table métier |
| KPI | `kpi_definition`, `kpi_version`, `kpi_setting`, `kpi_result`, `kpi_input_link` | Résultat relié aux lignes incluses et exclues |
| Écarts | `variance_instance`, `variance_component`, `explanation_request`, `explanation` | L'explication ne modifie jamais le réel |
| Droits de décision | `decision_right`, `delegation`, `approval_limit` | Seuils datés, par montant, criticité et portée |
| Calendriers | `business_calendar`, `calendar_day`, `sla_clock`, `sla_clock_event` | Jours ouvrés, jours fériés, pauses d'horloge |
| Hors ligne | `device_client`, `sync_operation`, `sync_conflict` | UUID client, version de base, conflit explicite |
| Accès invité | `guest_link`, `guest_access_log` | Une seule demande, expiration, révocation |
| Collaboration | `comment`, `mention`, `feedback` | Rattachés à un objet métier |
| Formalités privacy | `authority_filing`, `dpo_designation`, `impact_study` | Voir chapitre 29 |
| Abonnement | `offer`, `offer_version`, `subscription`, `entitlement` | Droits d'accès, sans donnée métier ; remplace `tenant_plan` |

**Tables des modules.** Chaque module possède les entités listées dans son chapitre (20 à 27). En H1 sont créées celles des Actifs, de la Maintenance et du module Commercial (§19.5), puis la part limitée des Opérations, des Stocks et de la Gestion décrite au §3.4.

## 8.4 Colonnes et contraintes communes

Pour toute table `TENANT_SCOPED`, prévoir au minimum :

- `id UUID PRIMARY KEY` ;
- `tenant_id UUID NOT NULL` ;
- `created_at TIMESTAMPTZ NOT NULL` ;
- `created_by UUID` lorsque pertinent ;
- `version INTEGER NOT NULL` pour le verrouillage optimiste des objets modifiables ;
- contraintes d'intégrité et index incluant `tenant_id` ;
- RLS `ENABLE` et `FORCE` ;
- aucune route d'accès non filtrée tenant.

Les associations entre deux objets tenant doivent vérifier que les deux objets appartiennent au même tenant. Préférer des clés étrangères composites `(tenant_id, object_id)` plutôt qu'un simple `object_id` isolé.

## 8.5 Partitionnement et idempotence

Le partitionnement mensuel peut être appliqué aux gros volumes d'événements et de télémétrie après mesure. La contrainte d'unicité d'une table partitionnée doit inclure les colonnes de partitionnement conformément aux règles PostgreSQL.

La garantie globale de déduplication ne doit donc pas dépendre uniquement d'une contrainte `UNIQUE` placée sur une table partitionnée. Un `idempotency_ledger` non partitionné ou un index de déduplication stable garantit l'unicité métier, puis l'événement est écrit dans la partition correspondante.

Aucune hypothèse de partitionnement HASH tenant n'est retenue avant benchmark et validation du plan de requêtes. Le partitionnement ne remplace jamais RLS.

**En H1, aucune table n'est partitionnée (ARB-76).** PostgreSQL refuse `UNIQUE (tenant_id, id)` sur une table partitionnée par date, et cette contrainte protège les clés entre tables d'un client.

## 8.6 Chaînage de preuve

Les événements significatifs et les preuves peuvent inclure :

- `tenant_sequence` monotone ;
- `previous_hash` ;
- `payload_hash` ou `content_hash` SHA-256 ;
- schéma, version de calcul et provenance ;
- horodatage source et horodatage réception.

La séquence doit être allouée de façon transactionnelle et ordonnée par tenant pour éviter les chaînes ambiguës en cas d'écritures concurrentes. H1 inclut append-only, chaînage et contrôle périodique. Un ancrage externe ou stockage WORM indépendant est une extension ultérieure, pas une dépendance payante.

**Portée du chaînage (ARB-20).** La séquence par tenant oblige à écrire les événements d'un même client l'un après l'autre. Elle convient aux événements significatifs : décisions, approbations, transitions, corrections, preuves, règles. Elle ne convient pas au flux de positions. Les positions et mesures brutes vont dans les tables de télématique ; un événement de scellement enregistre, par lot, le nombre de lignes, l'intervalle et l'empreinte.

**Débit maximal par tenant (ARB-58).** La séquence sérialise les écritures chaînées d'un même client, même quand plusieurs services écrivent en parallèle. Le partitionnement mensuel n'y change rien. Le plafond vaut 1 ÷ durée pendant laquelle la séquence est verrouillée : avec un verrou de 20 ms, il serait de 50 événements par seconde. C'est un calcul, pas une mesure.

- **Cible (HYPOTHÈSE, SD-05) :** 50 événements chaînés par seconde et par tenant, avec plusieurs services concurrents. Elle est mesurée avant la sortie de G1 (S-23) ; la valeur mesurée remplace alors celle-ci.
- **Ordre de grandeur du besoin, illustratif :** 1 000 actifs produisant chacun 20 événements significatifs par jour donnent 20 000 événements, soit 0,7 par seconde sur 8 heures. Les positions et mesures brutes, bien plus nombreuses, ne passent pas par la séquence.
- **Pour tenir la cible :** la séquence est prise en toute fin de transaction, aucun appel externe n'a lieu pendant le verrou, et un import écrit ses événements par groupes.
- **Si la cible n'est pas tenue :** chaînage asynchrone dans l'ordre de l'outbox, par décision d'architecture écrite. Les clients ne se bloquent jamais entre eux.

---

# 9. Données entrantes : import, qualité, saisie hors ligne

## 9.1 Sources prises en charge

- formulaires web et mobiles ;
- imports CSV, XLSX et JSON ;
- documents et pièces jointes ;
- API REST documentées et webhooks ;
- Traccar et sources GPS/télématiques ;
- capteurs IoT, CAN, OBD et J1939 si disponibles et compatibles ;
- systèmes métier du tenant (ERP, GMAO, TMS, achats, RH ou finance selon finalité et base légale) ;
- saisies terrain et relevés de compteurs.

## 9.2 Pipeline canonique

`Source → Connector → Inbox / Batch → Validation → Normalization → Canonical Event / Measurement → Evidence → Rule Evaluation → Twin Projection`.

Chaque lot d'import conserve la source, le tenant, l'auteur ou système émetteur, l'horodatage, le hash du fichier, le nombre de lignes, le statut de chaque ligne, les erreurs, les rejets, les doublons et le résultat de l'import.

H1 livre l'import traçable et idempotent. Les connecteurs ERP et le pipeline complexe multi-sources restent H2.

## 9.3 Contrat canonique d'une mesure

Une mesure normalisée porte, lorsque pertinent :

`tenant_id`, `entity_id`, `domain_id`, `process_id`, `source_system`, `source_record_id`, `event_time`, `observed_at`, `received_at`, `metric_code`, `value_numeric` ou `value_text`, `unit_code`, `quality_status`, `provenance`, `normalization_version`, `schema_version`, `evidence_ref`.

Les unités sont explicites et converties une seule fois. Les conversions de nœuds en km/h, secondes en heures, température, volume, distance et monnaie doivent être définies dans les adaptateurs et couvertes par tests.

## 9.4 Qualité des données

Statuts minimaux : `VALID`, `STALE`, `OUT_OF_RANGE`, `INCONSISTENT`, `UNVERIFIED`, `QUARANTINED`, `MISSING`, `INSUFFICIENT_DATA`, `NOT_AVAILABLE`.

La qualité dépend de la source, de la fraîcheur, de l'unité, de la cohérence, de la complétude et de la pertinence pour l'algorithme concerné. Une mesure peut être exploitable pour une visualisation mais insuffisante pour une décision.

## 9.5 Corrections et rejouabilité

Une correction ne remplace jamais silencieusement la donnée d'origine. Elle produit un événement de correction contenant `correction_of_event_id`, l'ancienne référence, la nouvelle valeur, la raison, l'auteur, l'heure, l'approbateur si requis et l'impact potentiel sur les évaluations.

Un changement de seuil, de règle ou de niveau de source n'est pas une correction : il ne déclenche aucun recalcul du passé (§7.4).

Les pipelines doivent supporter le rejeu contrôlé, la mise en quarantaine, les dead letters, la reprise et la reconstruction d'une projection.

## 9.6 Saisie terrain hors ligne (H1)

Le conducteur, le technicien et le magasinier travaillent dans des zones sans réseau. L'application web installable couvre hors ligne : signalement d'anomalie, inspection, relevé de compteur, temps et constats d'ordre de travail, photos.

- Chaque saisie porte un UUID client, l'heure locale, l'identifiant de l'appareil, la version de base et un état : brouillon, en attente, synchronisé, en conflit.
- L'envoi est rejouable sans doublon. Les photos reprennent après coupure.
- **Jamais de « dernier écrit gagne » silencieux** pour une approbation, un stock, une donnée financière, un cycle de vie ou une donnée de sécurité. Le conflit est montré à une personne.
- Les approbations, remises en service et mouvements de stock définitifs exigent le réseau.
- La donnée locale est limitée au périmètre de l'utilisateur et effacée à la révocation ou à la déconnexion.

La politique de conflit par entité est celle de O-09, adoptée comme HYPOTHÈSE. Elle se précise ainsi :

| Situation | Règle |
|---|---|
| Même saisie envoyée deux fois | Le serveur reconnaît l'identifiant créé par le téléphone et répond « déjà reçue » |
| Même fait saisi par deux personnes | Les deux saisies sont gardées et signalées « peut-être en double ». Une personne tranche |
| Ajout : panne, relevé, inspection, photo, plein | Toujours reçu. Un relevé impossible part en quarantaine, un plein reste « à vérifier » |
| Changement d'état : ordre de travail, immobilisation | Le téléphone envoie la version qu'il avait vue. Si elle a changé, les deux versions sont montrées |
| Envoi coupé | Il reprend où il s'est arrêté. Une saisie refusée reste visible avec son motif et ne bloque que celles qui en dépendent |
| Droit retiré ou téléphone perdu | Le serveur refuse l'envoi. Les données locales sont effacées à la prochaine connexion |

**Essais obligatoires :** double envoi, désordre, coupure au milieu d'une photo, application fermée pendant l'envoi, deux téléphones sur le même ordre, horloge fausse, session expirée, droit retiré, réponse arrivée trop tard. Critère : aucune perte et aucun doublon.

## 9.7 Règles d'import

- L'original est archivé, immuable, avec empreinte, auteur, lot, nombre de lignes, version de mapping et lignes rejetées.
- L'aperçu précède l'écriture ; chaque erreur est rattachée à sa ligne.
- Un réimport crée un nouveau lot. Il ne remplace rien sans flux explicite de remplacement ou d'annulation.
- Un doublon d'identité (châssis, immatriculation, numéro interne) est proposé à une personne, jamais fusionné automatiquement.
- Un connecteur n'est jamais supposé exister : l'import de fichier reste la voie de repli de toute intégration.
- L'original est gardé dans le lot lui-même tant que le stockage de fichiers n'est pas choisi (ARB-77). Le premier lot lit le CSV ; le XLSX attend le choix d'un lecteur (O-44).

## 9.8 Centre d'import : six étapes

`modèle → dépôt → correspondance des colonnes → contrôle → correction ou exclusion → publication`

- Rien n'alimente un indicateur avant la publication. Le bouton « Publier » reste inactif tant qu'un contrôle **rouge** n'est pas traité.
- Les correspondances de colonnes sont gardées et proposées au fichier suivant.
- Chaque ligne publiée devient une observation : métrique, valeur, heure, source, qualité. Une ligne exclue reste au journal avec le motif et l'auteur.
- L'écran pose la question quand le sens d'une colonne est ambigu, par exemple un montant hors taxe ou toutes taxes comprises.

## 9.9 Contrôles par type de donnée

| Donnée | Rouge : bloque la publication | Ambre : décision requise, publication possible |
|---|---|---|
| Compteur et carburant | Compteur en baisse ; actif inconnu ; quantité négative ; date future | Doublon possible (même carte, même quantité, moins de 10 minutes) ; volume supérieur au réservoir ; pleins trop rapprochés ; plein complet non indiqué |
| Ordres de travail | Actif inconnu ; clôture avant ouverture ; heures négatives | Clos sans pièces ni heures ; type absent ; numéro en double |
| Budget et standards | Version absente ; périodes qui se chevauchent ; ligne sans centre de coût | Standard périmé ; inducteur d'activité absent |
| Journal et balance | Écriture déséquilibrée (T1) ; champ obligatoire absent ; période hors du fichier | Compte sans mapping SCF ; doublon candidat (T2) ; jour non ouvré (T3) |
| Factures | Clé client ou fournisseur absente ; montant non numérique | Prix sous le tarif ; unité différente |
| Stock | Article inconnu ; quantité présente négative après mouvement | Comptage hors tolérance ; mouvement sans ordre de travail |
| Clients et obligations | Forme juridique ou régime absent ; exercice invalide | Code d'activité absent ; effectif non fourni |
| Dépenses | Montant, date ou poste absent ; salaire avec un équipement, un fournisseur ou un code de contrat sans fiche | Dépense peut-être saisie deux fois ; dépense sur un actif sorti du parc ; prix au litre anormal ; code de contrat sans fiche |

## 9.10 Registre des sources

Chaque source d'un client y figure : nature, niveau, cadence attendue, dernière livraison, état et **propriétaire**. Une source muette au-delà de sa limite alerte son propriétaire (`DQ-SRC-01`). Tout indicateur qui en dépend porte la mention périmé. Un client ne peut pas masquer une source en panne.

Selon la source, le premier import est le moment où la plupart de ces projets échouent : fichiers incomplets, identifiants différents d'un système à l'autre, personne pour corriger. La réponse du produit tient en trois points : mesurer la qualité (DQ-01 à DQ-05), nommer un propriétaire par source, refuser de calculer ce que la donnée ne permet pas.

## 9.11 Application du chauffeur

Le chauffeur transmet les données à la main quand il n'y a pas de boîtier, ou quand il ne répond plus (ARB-74).

- **Forme.** L'application web installable d'abord ; la même, dans une enveloppe Android, ensuite. Pas d'application native : la position en continu revient aux boîtiers et à Traccar.
- **Contenu.** Son véhicule, puis compteur, panne, plein, contrôle avant départ et mission. Le client choisit les boutons affichés. Le nombre d'envois en attente reste toujours visible.
- **Aucune position.** L'application n'en demande pas l'autorisation, et la position cachée dans une photo est retirée. Aucun classement, aucun calcul du temps de travail.
- **La source reste visible.** Une saisie n'écrase jamais une mesure ; l'écart est montré (O-25).
- **Essai d'abord**, sur au moins trois téléphones courants : mode avion, application fermée de force, téléphone redémarré, mémoire presque pleine, un jour sans réseau.
- **Encore ouvert** : compte sans adresse e-mail, effet d'un plein déclaré sur les coûts, heure de début d'une panne saisie sans réseau (O-36 à O-38).

---

# 10. Télématique optionnelle et Traccar auto-hébergé

## 10.1 Télématique non obligatoire

La télématique est une capacité activable tenant par tenant. Un tenant sans module télématique peut gérer ses organisations, processus, actifs, documents, contrôles, règles, décisions, workflows, actions, KPI et rapports.

Le produit expose des états de disponibilité distincts :

- `MANUAL_ONLY` ;
- `FILE_IMPORT_ONLY` ;
- `GPS_CONNECTED` ;
- `TELEMETRY_PARTIAL` ;
- `TELEMETRY_FULL` ;
- `TELEMETRY_DEGRADED` ;
- `TELEMETRY_UNAVAILABLE`.

L'absence de télémétrie ne signifie pas absence de jumeau numérique : l'état peut être construit à partir de données déclaratives, d'imports et d'événements.

## 10.2 Rôle de Traccar

Traccar est le serveur self-hosted de réception et de décodage des protocoles GPS pris en charge. Il reçoit les positions, événements et attributs disponibles, mais **n'est pas le système maître métier** de NextTransit.

NextTransit conserve ses propres :

- identifiants tenant et organisation ;
- identifiants d'entités opérationnelles ;
- registres d'appareils et mapping appareil-entité ;
- positions canoniques et mesures télématiques utiles ;
- preuves, contrôles, décisions, dossiers et historiques.

La base de données Traccar est séparée de la base principale NextTransit. L'accès aux tables internes Traccar par l'application métier est interdit ; l'intégration utilise ses interfaces documentées.

## 10.3 Version et composants de référence

Au 19 décembre 2026, la version officielle Traccar publiée la plus récente consultée est **6.18.1**. La version doit être épinglée dans les environnements et les tests, puis mise à jour selon une procédure de qualification sécurité et compatibilité. La version n'est pas figée à vie.

Traccar peut utiliser PostgreSQL en production selon sa documentation. Une instance Traccar et sa base sont placées dans un segment réseau dédié ; elles ne partagent pas le schéma métier principal.

## 10.4 Flux d'intégration

```text
GPS / TRACEUR / APPLICATION MOBILE / CAN
                    |
              TRACCAR SELF-HOSTED
          (protocoles / décodage / événements)
                    |
         +----------+------------+
         |                       |
  Position Forwarding      Event Forwarding
   HTTP JSON / HTTPS         HTTP JSON / HTTPS
         |                       |
         +-----------+-----------+
                     |
              TELEMETRY INBOX
          (authentification, hash, idempotence)
                     |
             TELEMETRY ADAPTER
          (mapping serveur, normalisation)
                     |
        +------------+-------------+
        |                          |
   PostgreSQL/PostGIS         BullMQ + Valkey
        |                          |
  Twin / History / Evidence   Retry / Replay / Jobs
```

Les webhooks sont adaptés à la livraison proche du temps réel, mais ils ne sont pas considérés comme une source de persistance garantie. Traccar documente des tentatives de retry et des limites de file. La documentation consultée indique par défaut `forward.retry.count = 10` et `forward.retry.limit = 100` positions en attente ; ces valeurs par défaut doivent être explicitement configurées, surveillées et adaptées à la charge. Après épuisement des tentatives ou saturation de la limite, des positions peuvent être abandonnées. NextTransit doit donc posséder :

1. une inbox durable avec accusé de réception après persistance ;
2. une clé d'idempotence ;
3. des tentatives de reprise internes et une file dead-letter ;
4. une réconciliation périodique via l'API REST Traccar ;
5. une détection des trous temporels ;
6. un rapport d'écart et un workflow de résolution.

Le WebSocket peut alimenter une vue live, mais n'est pas le mécanisme d'ingestion historique durable.

## 10.5 Multi-tenant et mapping des appareils

L'appareil n'appartient jamais à un tenant parce qu'un payload le déclare. L'association est réalisée côté serveur par `device_mapping`, avec identifiant externe, instance Traccar, période de validité, entité cible, vérificateur et preuve d'attribution.

Un IMEI ou identifiant fournisseur ne peut être actif dans deux tenants à la fois, sauf cas de partage contractuel explicitement modélisé. Tout appareil inconnu ou ambigu est placé en quarantaine ; il n'est visible d'aucun tenant.

Le partage d'une instance Traccar pour plusieurs tenants est autorisé seulement si le contrôle d'accès, le mapping et les tests d'isolation sont démontrés. Une instance dédiée peut être déployée pour un client exigeant une isolation supérieure, sans introduire de service géré payant.

## 10.6 Timestamps, ordre et unités

Conserver séparément :

- `device_time` : temps déclaré par l'appareil ;
- `fix_time` ou temps d'observation défini par le protocole ;
- `received_at` : réception par Traccar ;
- `ingested_at` : persistance dans NextTransit.

La règle de choix du temps de mesure est documentée par protocole. Une trame tardive ne doit pas écraser l'état le plus récent du jumeau. Les événements hors ordre restent dans l'historique et sont projetés selon leur temps métier, avec indication de confiance temporelle.

## 10.7 Sécurité et exploitation Traccar

- ports de protocoles strictement limités aux appareils activés ;
- interface d'administration non exposée publiquement sans contrôle ;
- jetons API dédiés, rotation et droits minimaux ;
- reverse proxy TLS pour les flux HTTP ;
- base Traccar séparée, sauvegardée et surveillée ;
- version et digest de l'image épinglés ;
- suivi des CVE et mises à jour de sécurité ;
- limites de forwarding documentées et testées ;
- réconciliation API avec fenêtre glissante et curseur persistant ;
- procédures de récupération après coupure réseau et after-burst ;
- aucun géocodage ou service cartographique payant requis.

## 10.8 Constats à revérifier sur la version épinglée

- La documentation Traccar décrit une reprise pour le renvoi des **positions** (`forward.retry.*`), mais aucun réglage équivalent pour le renvoi des **événements**. La réconciliation doit donc couvrir aussi les événements (consultée le 19/12/2026).
- Lors des essais internes sur la version 6.15.2, la reprise d'envoi a échoué sur une erreur du serveur. Le test est à refaire sur la version retenue avant de s'appuyer sur cette fonction.
- Un appareil Traccar sans propriétaire ne doit **jamais** être attribué à l'organisation qui lance une synchronisation. Il part en quarantaine.

## 10.9 Place de Flespi

Traccar reste la source principale. Flespi reste **opérationnel pour les essais et pour le secours** (ARB-52, décision du porteur). C'est un service tiers, hébergé hors de notre contrôle : son utilisation dépend de la configuration retenue par l'administrateur SaaS, et le produit fonctionne sans lui.

**Réglage par l'administrateur SaaS**

| Mode | Effet |
|---|---|
| `DISABLED` | Flespi n'est pas lu. C'est l'état initial d'un nouveau client, pour que l'activation soit toujours un choix |
| `TEST_ONLY` | Qualifier un boîtier, vérifier un décodage, comparer avec Traccar. Les positions restent marquées « essai » et n'alimentent ni jumeau, ni alerte, ni KPI |
| `TEST_AND_BACKUP` | Essais, plus secours quand Traccar est muet |

- Le réglage existe au niveau de la plateforme et peut être précisé par client. Le plus restrictif des deux s'applique.
- Seul l'administrateur SaaS le modifie. Chaque changement enregistre auteur, date, motif et ancienne valeur. L'administrateur du client voit le mode actif, sans pouvoir le changer.
- Le jeton Flespi est stocké comme un secret côté serveur, jamais affiché ni envoyé au navigateur. Ce réglage ne donne à l'administrateur SaaS aucun accès aux positions du client (§5.2).

**Fonctionnement du secours**

1. Flespi est lu seulement si Traccar n'a fourni aucune position pour l'appareil depuis 5 minutes (HYPOTHÈSE, SD-42). Le délai se règle selon la fréquence d'envoi du boîtier.
2. Les positions passent par la même inbox, le même mapping et la même quarantaine que celles de Traccar. Un appareil inconnu n'est attribué à aucun client.
3. Chaque position garde sa source. L'écran affiche « secours Flespi » et l'état `TELEMETRY_DEGRADED`.
4. Dès que Traccar reprend, il redevient la source. Une position reçue des deux côtés n'est comptée qu'une fois.
5. Si Flespi est désactivé ou muet à son tour, l'état devient `TELEMETRY_UNAVAILABLE` : âge de la dernière position affiché, saisie manuelle.

**Deux conditions à vérifier avant d'activer le secours**

- **Le chemin du boîtier.** Le secours n'aide que si les données parviennent à Flespi sans dépendre de Traccar : second serveur réglé dans le boîtier, ou Flespi placé en relais devant Traccar. Dans le second cas, les positions passent par Flespi en permanence, pas seulement en secours. À qualifier par modèle de boîtier.
- **La conformité.** Pour les données d'un client réel, l'activation enregistre la référence de l'analyse de transfert exigée par le chapitre 29 (O-34).

---

# 11. Jumeau numérique

## 11.1 Définition

Le jumeau numérique est la représentation numérique, historisée et contextualisée d'une entité physique, organisationnelle ou logique et de ses relations avec l'activité de l'entreprise.

Il ne se limite pas à la visualisation 3D d'un véhicule. Il peut représenter une machine, un site, une ligne de production, un contrat, un processus, une expédition, un équipement, une unité opérationnelle ou un système composé.

## 11.2 Niveaux de maturité

| Niveau | Capacité | Livraison |
|---|---|---|
| DT-0 — Registry Twin | Identité, structure, relations, propriétaire, site, type et statut | Socle H1 |
| DT-1 — State Twin | Historique et état courant observé/déclaré, source, fraîcheur et qualité | H1 |
| DT-2 — Analytical Twin | Tendances, corrélations et projections calculées, rattachées au jumeau. Les KPI du premier lot sont livrés dès H1 par le registre des KPI, et la tendance d'usure par le §17.10 | H2 |
| DT-3 — Predictive Twin | Modèles physiques/statistiques, RUL et scénarios avec incertitude | H2 après calibration |
| DT-4 — Simulation / What-if | Simulation d'options, contraintes et conséquences | H3 ou H2 ciblé selon valeur |

Aucun rendu 3D n'est obligatoire pour DT-0 ou DT-1. Une vue de graphe, une carte, une chronologie et une fiche d'état peuvent constituer un jumeau numérique utile.

## 11.3 Contrat d'état

Chaque état du twin est qualifié par :

`entity_id`, `state_type`, `state_time`, `observed_at`, `received_at`, `source`, `quality`, `coverage`, `confidence`, `payload_schema_version`, `model_version`, `evidence_id`.

Les types d'état sont `OBSERVED`, `DECLARED`, `DERIVED`, `ESTIMATED`, `PREDICTED` et `DESIRED`. Un état désiré n'est jamais confondu avec un état observé.

## 11.4 Twin sans télématique

Le twin doit rester utile si aucun module GPS ou capteur n'est activé. Il se construit à partir :

- des imports et saisies ;
- des documents et événements opérationnels ;
- des états déclarés ou contrôlés par une personne ;
- des ordres et résultats d'intervention ;
- des données d'ERP ou autres systèmes connectés ultérieurement.

Les attributs dépendant d'un capteur absent sont `NOT_AVAILABLE`, pas zéro.

## 11.5 Relations et simulation

Les relations typées représentent la composition, la dépendance, l'affectation, la localisation, la responsabilité, la participation à un processus et les liens contractuels. Toute simulation est distincte de la mesure réelle et conserve ses hypothèses, paramètres, version de modèle et intervalle d'incertitude.

## 11.6 Projection d'état d'un actif

Le jumeau DT-1 est l'unique projection d'état. Il sépare deux notions que les écrans ne mélangent jamais :

- **cycle de vie**, propriété du module Actifs : brouillon, actif, en transfert, sorti ;
- **disponibilité**, dérivée des événements de Maintenance et d'Opérations : disponible, indisponible planifié, indisponible non planifié, inconnu.

La disponibilité n'est pas une valeur saisie librement. Une déclaration manuelle crée un événement daté, avec auteur et motif. Sans information suffisamment fraîche, l'état est « inconnu ».

**Cause d'indisponibilité (ARB-30).** Les six états de la source se lisent ainsi :

| État affiché | Disponibilité | Cause | Compté dans FL-02 |
|---|---|---|---|
| Disponible | Disponible | — | Non |
| En atelier | Indisponible, planifié ou non selon l'origine | Travail en cours | Seulement si non planifié |
| En attente de pièces | Hérite de l'origine | Pièce manquante | Seulement si non planifié ; durée isolée |
| En panne | Indisponible non planifié | Déclaration, alerte ou panne | Oui, de la déclaration à la remise en service |
| Arrêt planifié | Indisponible planifié | Créneau d'atelier ou contrôle légal réservé | Non |
| Inactif | Hors calcul de disponibilité | Stocké, en attente de sortie | Non |

Un retard, une échéance proche ou un doute sur la donnée sont des **marqueurs** posés sur l'état. Ils ne le changent pas. Un arrêt planifié qui dépasse son créneau reste planifié jusqu'à la fin prévue, puis devient non planifié à partir de cette heure. Cette règle est adoptée comme **HYPOTHÈSE** (O-03). Elle modifie directement FL-02 et la ventilation de FL-01 : les deux indicateurs affichent cette marque jusqu'à l'accord du client (§16.3).

**Période suivie (ARB-66).** Un actif est suivi de son activation à la fin du jour de sortie dit par le client. Si ce jour est inconnu, le suivi s'arrête à l'heure de l'enregistrement. Un actif ne sort pas du parc avec une immobilisation ou un ordre de travail ouvert.

**« Inconnu ».** Un actif suivi sans aucun fait dans la période (relevé valide, anomalie non rejetée, immobilisation ou remise en service signée) est « inconnu ». Il ne compte pas dans le taux et son nombre s'affiche à côté. Cette définition est livrée, **à confirmer par Akram** : un seul fait suffit, sans limite de fraîcheur. Une limite de fraîcheur viendra avec AM-05.

---

# 12. Salles de contrôle

## 12.1 Deux Control Rooms distinctes

### Control Room tenant

Espace opérationnel où les utilisateurs d'une entreprise surveillent les opérations, les exceptions, les dossiers, les décisions, les actions et les résultats de leur périmètre.

### Control Room SaaS

Espace réservé à l'équipe NextTransit pour surveiller la santé technique de la plateforme, les files de tâches, les intégrations, les erreurs, la capacité, les mises à jour, les releases, les incidents et les accès de support. Il ne constitue pas une porte d'accès métier universelle aux données des tenants.

## 12.2 Control Room tenant — fonctions obligatoires

- vue de synthèse des états et exceptions ;
- files par priorité, statut, domaine, site et responsable ;
- signalement des dossiers en retard ou sans propriétaire ;
- fiche de contrôle avec preuves, règle, confiance, décision et actions ;
- état du jumeau numérique et fraîcheur des sources ;
- timeline des événements et décisions ;
- KPI, coûts, risques et valeur ;
- cartographie uniquement si la géolocalisation est activée ;
- notifications in-app et e-mail auto-hébergé ;
- filtres tenant, organisation, unité, site, domaine et rôle ;
- export autorisé et traçable.

## 12.3 Salle de contrôle réellement opérationnelle

Pour les opérations nécessitant un fonctionnement par équipe ou par quart, prévoir :

- prise de poste et fin de poste ;
- registre de quart ;
- passation structurée entre équipes ;
- liste des incidents, risques et tâches non résolues ;
- responsable de permanence et contacts d'escalade ;
- communications liées à un incident ;
- horodatage des décisions et changements de responsabilité ;
- accusé de réception des passations ;
- journal opérationnel de la journée.

Ces fonctions sont configurables par tenant et par activité. Elles ne supposent pas que toutes les entreprises utilisent des équipes en rotation.

## 12.4 Control Room SaaS — fonctions internes

- état API, web, DB, stockage, workers et files ;
- backlog par file, jobs en échec, dead letters ;
- retard d'ingestion Traccar et dernière réconciliation ;
- erreurs par connecteur ;
- état des backups, restore tests et certificats ;
- capacité CPU, RAM, disque, connexions DB et réseau ;
- déploiements, versions, migrations et rollback ;
- incidents de sécurité et accès support temporaires ;
- état des versions de packs et modèles publiés ;
- quotas et alertes techniques par tenant.

## 12.5 Mode dégradé

Lorsque la télématique est interrompue, le système :

1. affiche la date de dernière donnée réelle ;
2. réduit la fraîcheur et la confiance des informations concernées ;
3. désactive les calculs qui exigent un flux actuel ;
4. conserve les imports, saisies, documents, workflows et décisions non dépendants du GPS ;
5. permet de poursuivre les opérations selon les procédures tenant ;
6. crée une exception technique si la coupure dépasse le seuil configuré.

Aucun écran ne doit simuler un véhicule « en ligne » ou un état actualisé pendant une coupure.

## 12.6 Priorisation des files

Le rang d'un élément combine gravité, criticité de l'entité, urgence et retard. La formule est versionnée, affichée et configurable. Les classes de règles du §14.7 donnent l'urgence initiale. Un élément sans propriétaire remonte toujours.

---

# PARTIE III — INTELLIGENCE DÉCISIONNELLE

# 13. Boucle Données → Apprentissage

La boucle est la colonne vertébrale fonctionnelle :

`DATA → EVIDENCE → SIGNAL → CORRELATION → CONTROL CASE → DECISION → ACTION → OUTCOME → LEARNING`.

| Maillon | Objet persistant | Rôle | Règle anti-illusion |
|---|---|---|---|
| 1. Data | `source_record`, `event_log`, mesure | Capturer faits, source et temps | Une valeur non renseignée n'est pas zéro |
| 2. Evidence | `evidence` | Figer les éléments utilisés | Une correction crée une nouvelle preuve |
| 3. Signal | `signal`, `rule_evaluation` | Résultat d'une règle ou d'un modèle | Un signal n'est pas une preuve de faute |
| 4. Correlation | `correlation`, `correlation_signal` | Relier les signaux selon une logique documentée | Ne pas fusionner des événements sans lien métier |
| 5. Control Case | `control_case` | Dossier de traitement et responsabilité | Pas de clôture sans résultat ou motif |
| 6. Decision | `decision`, `decision_approval` | Choix autorisé, motif et conditions | L'IA ne signe pas une décision réservée à l'humain |
| 7. Action | `action`, `action_execution` | Exécution d'une décision | L'exécutant et l'approbateur sont distingués selon la SoD |
| 8. Outcome | `outcome`, `value_ledger` | Mesurer effet et valeur | Non mesurable n'est pas zéro |
| 9. Learning | `learning_feedback` | Observer et proposer l'évolution des règles | Aucun seuil ne change sans nouvelle version approuvée |

## 13.1 Signal, alerte et exception — distinctions

- Un **événement** est un fait arrivé ou reçu.
- Une **évaluation** est l'exécution d'une règle ou d'un modèle sur des entrées qualifiées.
- Un **signal** est le résultat significatif d'une évaluation.
- Une **alerte** est un mécanisme de notification d'un signal ou d'une échéance.
- Une **exception** est un état non conforme, incohérent ou hors politique.
- Un **dossier de contrôle** est l'objet de traitement qui rassemble preuves, responsabilités, décisions, actions et résultats.
- Une **décision** est un choix explicite et autorisé.
- Une **action** est le travail ordonné ou exécuté.
- Un **résultat** est la mesure après action.

Ces termes ne sont pas interchangeables dans le code, les écrans, les exports ou les rapports.

## 13.2 Corrélation

La corrélation est déterministe en H1/H2 initial : clé métier, même entité, même famille de contrôle, fenêtre temporelle et règles de regroupement affichées. La corrélation statistique ou causale est une capacité distincte, versionnée et validée.

Un même dossier peut regrouper plusieurs signaux reliés ; deux anomalies indépendantes sur le même actif ne doivent pas être fusionnées automatiquement.

## 13.3 Apprentissage

Les taux d'acceptation, de confirmation, de non-mesurabilité et la valeur cumulée sont calculés à partir des événements historiques. Les dénominateurs sont spécifiés : les résultats non mesurables sont affichés séparément, jamais assimilés à un succès.

## 13.4 Déclinaison de la boucle par domaine

Les codes L1 à L8 sont ceux du document d'architecture NextTransit. Une boucle n'existe que si un résultat mesuré modifie une décision, un plan, un seuil ou une règle suivante. Une alerte suivie d'une tâche close n'en est pas une.

| Boucle | Déclencheur → enregistrement → décision → résultat → apprentissage |
|---|---|
| Fiabilité (L2) | Relevé, inspection ou anomalie → ordre de travail, pièces, temps → constat et vérification → remise en service → contrôle de récidive à 30 jours → révision du plan, du diagnostic ou du fournisseur |
| Qualité des actifs | Import ou saisie → doublon, complétude, fraîcheur → correction → profil de qualité de la source |
| Stocks (L3) | Besoin → réservation ou rupture → demande, commande → réception, délai, prix → sortie → révision des paramètres et du fournisseur |
| Opérations (L1) | Mission → préparation, affectation → exécution et motifs de retard → replanification ou clôture → activité réelle → révision des capacités |
| Gestion (L4) | Budget ou standard → réel → décomposition de l'écart → explication et preuve → contrôlabilité → action → résultat → prochaine prévision |
| Clôture comptable (L5) | Import → tests, rapprochement → exceptions → correction → clôture approuvée → qualité du prochain import |
| Fiscalité (L6) | Source officielle → règle validée → applicabilité → préparation, dépôt, reçu, paiement → revue de la période suivante |
| Audit (L7) | Risque → instantané, test, échantillon → constat → réponse → action → nouveau test indépendant → récidive |
| Retour sur les règles (L8) | Recommandation → acceptée, modifiée, rejetée ou sans suite, avec motif → issue réelle → révision gouvernée de la règle |

## 13.5 Revue du résultat

Toute action issue d'une décision fixe dès le départ : l'effet attendu, la valeur de référence, la date de revue et les facteurs qui pourraient fausser la comparaison. À la date prévue, le résultat est `CONFIRMED`, `NOT_CONFIRMED` ou `NOT_MEASURABLE`. Une revue en retard apparaît dans la salle de contrôle.

« Action faite » et « problème confirmé » sont deux informations différentes. Le système enregistre les deux, sinon il apprendrait que toute alerte traitée était juste.

Échéances de revue proposées par défaut : 30 et 90 jours après l'approbation (HYPOTHÈSE, SD-06). À l'écran, « comme prévu » ou « mieux » correspond à `CONFIRMED`, « moins bien » à `NOT_CONFIRMED`, « inconnu » à `NOT_MEASURABLE`.

## 13.6 Mesures par boucle et maturité de l'apprentissage

| Boucle | Mesures suivies |
|---|---|
| L1 Opérations | Service à l'heure, respect du plan, part de retards expliqués, coût par mission |
| L2 Fiabilité | Temps de réparation, pannes répétées, respect du préventif, immobilisation, réparation réussie du premier coup |
| L3 Stocks | Exposition à la rupture, taux de service, écart de délai, ponctualité fournisseur, stock dormant |
| L4 Gestion | Écart, part contrôlable et inexpliquée, biais de prévision, délai de réponse, efficacité des actions |
| L5 Clôture | Écritures déséquilibrées, doublons, rapprochement, couverture du mapping, âge des exceptions, délai de clôture |
| L6 Fiscalité | Dépôts à l'heure, préparation, charge des réviseurs, fraîcheur des règles, tests de calcul |
| L7 Audit | Couverture des risques, complétude des preuves, constats répétés, corrections validées |
| L8 Règles | Précision vérifiée, couverture, dérogations motivées, abstentions, revues faites |

| Maturité | Ce qui apprend | Horizon |
|---|---|---|
| 1 | Une personne lit l'issue et approuve un nouveau paramètre. Aucun réentraînement | H1 |
| 2 | Statistiques simples, comparées à une référence naïve | H2, sauf la tendance d'usure (§17.10) |
| 3 | Modèle évalué sur des issues étiquetées, en mode `SHADOW` d'abord | H2 ou H3 |
| 4 | IA générative locale, pour des brouillons cités | H3 |

## 13.7 Cycle de vie d'une décision

Exigence du porteur (22/12/2026) : une décision ne disparaît jamais après sa validation.

| Étape | Ce que le produit garde |
|---|---|
| 1. Détection | L'alerte, l'écart ou le constat d'une personne |
| 2. Dossier | La question, les preuves figées, l'échéance |
| 3. Analyse et autorisation | Les options, dont « ne rien faire », le décideur, le motif, les plafonds de montant réglés par le client |
| 4. Exécution | L'action, son responsable, son délai et la preuve qu'elle est faite |
| 5. Résultat | L'effet attendu face à l'effet constaté, le coût prévu face au coût réel, puis l'issue du §13.5 |
| 6. Apprentissage | La leçon écrite par une personne, et ce qu'elle change dans une règle ou un seuil |

- La décision est figée et ne se rouvre pas ; un autre choix est un autre dossier. Seul son suivi continue, jusqu'à la revue.
- « Ne rien faire » et l'abstention ont aussi une date de revue.
- Un suivi en retard entre dans le **registre des exceptions**, un écran à part : contrôles échoués, données incohérentes, seuils dépassés, dossiers sans suite. Exception et alerte restent deux objets distincts (§13.1).
- **Aucun seuil ne change seul.** Le produit propose, une autre personne approuve, et la nouvelle version est gardée.
- **« Ce que coûte l'attente ».** Pour un équipement à l'arrêt, reporter coûte ses journées d'arrêt. Pour un équipement qui roule encore, le risque de panne s'affiche « non chiffré » : aucune probabilité n'est inventée. Méthode à confirmer par Akram.

---

# 14. Règles, politiques et décisions

## 14.1 Huit responsabilités distinctes

| Composant | Responsabilité | Ne doit pas faire |
|---|---|---|
| Regulatory Registry | Sources, textes, articles, dates et versions de réglementation | Interpréter ou publier seul une obligation |
| Rule Registry | Définition, portée, version et cycle de vie des règles | Exécuter du code arbitraire |
| Policy Engine | Résoudre les politiques et contraintes applicables | Effacer une obligation légale applicable |
| Evaluation Engine | Évaluer les conditions déterministes sur données qualifiées | Inventer des données manquantes |
| Calculation Engine | Exécuter les formules et calculs numériques versionnés | Transformer un résultat estimatif en mesure |
| Model Registry / Runtime | Gérer les modèles analytiques et physiques, paramètres, runs et validations | Activer un modèle non validé en production |
| Decision Engine | Combiner règles, politiques, preuves, risques et options | Approuver à la place d'une personne lorsque SoD l'interdit |
| Workflow Engine | Orchestrer étapes, rôles, timers, escalades et transitions | Modifier silencieusement une instance en cours |

## 14.2 Hiérarchie de règles

La plateforme doit distinguer au minimum :

1. **Invariants plateforme** : sécurité, isolation, intégrité, contrôles anti-fuite et invariants de calcul.
2. **Obligations réglementaires applicables** : règles issues de textes officiels, dans leur portée et période de validité.
3. **Règles sectorielles** : modèles proposés dans les packs sectoriels, activés après validation du périmètre.
4. **Politiques et procédures tenant** : règles internes, seuils, délégations, niveaux de service et validations.
5. **Règles de processus** : conditions propres à une procédure ou une opération.

Une règle tenant peut être plus stricte si cela est licite, mais ne peut pas désactiver une obligation réglementaire applicable ni neutraliser un invariant de sécurité.

La résolution ne doit pas se réduire à « la règle la plus prioritaire gagne ». Il faut d'abord déterminer juridiction, portée, catégorie d'entité, activité, date d'effet et conditions d'application. Deux exigences contradictoires ou dont le périmètre est incertain donnent `REVIEW_REQUIRED`.

## 14.3 Moteur déterministe interne

Pour respecter la politique sans licence payante, le cœur de décision est développé en TypeScript dans un package isolé, avec :

- tables de décision déclaratives ;
- opérateurs typés et contrôlés ;
- unités et conversions explicites ;
- expressions sans exécution de JavaScript arbitraire ;
- version, date d'effet et hash de contenu ;
- ordre d'évaluation reproductible ;
- résultat `PASS`, `FAIL`, `REVIEW_REQUIRED`, `INSUFFICIENT_DATA` ou `ERROR` ;
- explication des faits utilisés et de la règle appliquée ;
- golden datasets et tests de non-régression.

Le moteur interne est un sous-projet autonome avec ADR, contrat d'entrée/sortie, test de performance et gate de sécurité. DMN peut inspirer la forme des tables de décision ; l'implémentation ne prétend pas être un moteur DMN complet tant qu'une conformité au standard n'a pas été démontrée.

## 14.4 Gestion des règles par l'administrateur SaaS

L'administrateur SaaS peut :

- créer une règle globale ou un pack ;
- importer une source officielle et en conserver la copie/empreinte ;
- rédiger une interprétation candidate ;
- définir la portée, la date de publication et la date d'effet ;
- associer des tests, cas de référence et explications ;
- proposer une nouvelle version ou une dépréciation ;
- observer les tenants concernés et les dépendances de décisions historiques.

Il ne peut pas transformer seul une interprétation en obligation légale publiée. Une modification réglementaire exige au minimum une validation juridique compétente, une revue métier, une série de tests et une approbation de release distincte de l'auteur.

## 14.5 Cycle de vie

`DRAFT → SOURCE_VERIFIED → LEGAL_REVIEW → DOMAIN_REVIEW → TESTED → APPROVED → SCHEDULED → ACTIVE → SUPERSEDED / SUSPENDED`.

Les versions `ACTIVE` et `SUPERSEDED` sont immuables. Une correction crée une nouvelle version. Un rollback désactive la nouvelle version pour les nouvelles évaluations, sans réécrire les décisions antérieures.

## 14.6 Mise à jour d'une loi ou d'une réglementation

Quand un organisme public publie un texte modifiant une exigence :

1. veille sur les sources officielles et capture horodatée ;
2. identification du texte, des articles modifiés et de la publication ;
3. comparaison avec la version précédente ;
4. identification des activités, entités et tenants concernés ;
5. analyse juridique de portée et date d'effet ;
6. rédaction de la nouvelle règle ou du nouveau pack ;
7. validation métier et juridique ;
8. golden datasets et time-travel ;
9. approbation indépendante ;
10. publication planifiée ;
11. notification des tenants concernés et consigne d'adaptation ;
12. surveillance de l'application et possibilité de suspension.

Aucune IA, extraction automatisée ou surveillance web ne publie seule une règle légale active.

## 14.7 Classes de règles d'alerte

| Classe | Nature | Horizon |
|---|---|---|
| **P0** | Échéance préventive, date, anomalie déclarée, limite dépassée lors d'une inspection saisie par une personne, consommation face à la référence de l'actif | H1 |
| **P1** | Condition technique mesurée en direct ; exige une source N3 active sur l'actif | H2 |
| **P2** | Risque tiré de l'historique (répétition, coût croissant) ; estimation, pas un diagnostic | H1 si l'historique suffit |
| **P3** | Statistique ou apprentissage automatique | Non construit ; dossier H2/H3 |
| **DQ** | Qualité des données : source muette, compteur incohérent, import en échec | H1 |
| **Modules** | Règles `CT`, `BK`, `AU`, `TX`, `SG`, `OP`, `DC` propres à chaque domaine | Avec le lot du module |

Chaque alerte a un propriétaire, un délai, une issue de clôture et une revue (§14.11). Le catalogue complet des 77 règles de la source figure à l'annexe J.

## 14.8 Règles légales et fiscales : publier n'est pas appliquer

| Étape | Responsable | Résultat |
|---|---|---|
| Capture de la source officielle | Plateforme | Texte archivé, daté, avec empreinte |
| Rédaction et tests | Praticien désigné | Règle candidate |
| Validation juridique ou fiscale | Réviseur qualifié et nommé, distinct de l'auteur | Règle publiée au registre |
| Applicabilité au client | Réviseur nommé du client ou de son cabinet | Décision datée avec faits à l'appui |
| Échéance et dossier | Client | Obligation suivie |

Une règle non confirmée ne crée **jamais** d'échéance définitive ni de blocage. Une règle interne au client porte `TENANT_APPROVED` et ne se présente jamais comme une obligation légale. Correspondance des statuts du pack :

| Statut NextTransit | Statut du registre |
|---|---|
| Draft, Unconfirmed | `DRAFT`, `SOURCE_VERIFIED` |
| In review | `LEGAL_REVIEW`, `DOMAIN_REVIEW`, `TESTED` |
| Released | `APPROVED`, `SCHEDULED`, `ACTIVE` |
| Retired | `SUPERSEDED`, `SUSPENDED` |

## 14.9 Dossier de décision

Un dossier de décision contient : le constat et ses preuves, la fiabilité, au moins deux options quand elles existent (dont « ne rien faire »), les contraintes, les conséquences opérationnelles et économiques avec leur nature, le décideur compétent, l'échéance, l'option retenue, les options rejetées et leur motif, l'action, l'effet attendu et la date de revue.

**Objet du dossier (ARB-60).** Un dossier vise un actif, un lieu de l'organisation ou un contrat. L'anomalie d'origine est facultative. Un nouveau domaine qui ouvre un dossier apporte trois choses :

- son lien d'origine, facultatif dans la table commune ;
- la route et le bouton « Décider », qui ouvre un dossier prérempli sans autoriser aucune action ;
- **ce qui confirme ses enregistrements**, fixé par Akram. Sans confirmation, la fiabilité est basse : on ne peut qu'inspecter ou s'abstenir.

**Données figées.** Au moment de décider, les données d'entrée sont copiées dans une forme versionnée (`case_inputs`), avec leur empreinte SHA-256. Une nouvelle forme s'ajoute, une ancienne ne se réécrit pas. Un indicateur peut servir de preuve : il est alors figé avec toutes ses lignes (§16.1).

**« Traçable », pas « opposable ».** Un dossier exporté prouve ce qui était dans NextTransit à cette date. Sa valeur devant un juge ou une administration demande l'avis d'un juriste.

## 14.10 Droits de décision

- La matrice du client fixe les seuils par montant, criticité, sécurité, obligation, impact client et ressource. Elle est datée et versionnée, jamais codée en dur.
- Une décision locale est libre dans les limites fixées. L'escalade n'a lieu que si l'autorité ou le risque est dépassé.
- Dérogation, risque accepté, report, substitution et recommandation rejetée exigent un motif et un responsable.
- Le demandeur n'approuve pas sa propre demande lorsque la séparation des tâches s'applique.
- Un retour d'expérience ne change un standard, un plan ou une règle que par une nouvelle version approuvée.
- Une nouvelle version de la matrice s'applique aux **nouveaux** dossiers. Elle ne réécrit pas l'historique.

**Formes d'approbation**

| Forme | Règle |
|---|---|
| Approbation simple | Le rôle désigné approuve dans sa limite |
| Escalade | Le premier approbateur confirme, le suivant approuve ; les deux noms sont conservés |
| Double contrôle | Publication, règle, clé de répartition : le proposant n'approuve jamais sa proposition |
| Dérogation | Possible avec motif obligatoire, visible en audit et dans la revue des règles |
| Délégation | Délégué nommé, date de fin, mention sur chaque dossier approuvé |
| Abstention | « Pas de décision maintenant », avec date de revue ; le dossier reste au registre |

## 14.11 Alerte : contenu, gravité et délai

Une alerte dit en une phrase ce qui se passe, pourquoi le système le pense (règle, version, valeurs), quelle est la fiabilité, qui en répond, ce qu'il peut faire et avant quand. Sans propriétaire, délai, preuve et issue de clôture, ce n'est qu'une notification.

| Gravité | Sens | Délai par défaut (HYPOTHÈSE) | Diffusion |
|---|---|---|---|
| ● Critique | Agir aujourd'hui : sécurité, loi, arrêt d'activité | 4 heures ouvrées | Application, téléphone, e-mail ; escalade à l'échéance |
| ▲ Haute | Agir cette semaine | 2 jours ouvrés | Application, e-mail |
| ◆ Moyenne | Traiter à la prochaine routine | 5 jours ouvrés | Résumé quotidien ou hebdomadaire |
| ○ Information | Aucune action requise | Aucun | Résumé, historique |

Une règle peut fixer un autre délai (annexe J). L'escalade a lieu **à l'échéance du délai**, jamais avant : d'abord au responsable du propriétaire, puis au responsable de budget.

**À partir de la sixième alerte critique ouverte (ARB-55).** Le budget est de cinq alertes critiques ouvertes par dépôt, ou par entité sans dépôt (HYPOTHÈSE, SD-08). Ce qui se passe ensuite :

1. La sixième alerte est levée normalement, dans la **même liste** que les autres, avec son propriétaire et son délai. Il n'existe pas de file cachée.
2. Un bandeau « Tri demandé : 6 alertes critiques ouvertes » s'affiche en haut de la liste et de l'accueil du responsable du dépôt. Il reçoit **une seule** notification de tri.
3. Tant que le bandeau est ouvert, les nouvelles alertes critiques s'ajoutent à la liste et au compteur. Leurs notifications sont regroupées dans celle du tri, sauf pour leur propriétaire, qui est toujours prévenu.
4. Le responsable trie : il fixe un ordre de traitement, réaffecte, ou ferme avec une issue. Il ne peut ni masquer, ni fermer en lot sans issue.
5. Le tri ne suspend **aucun délai**. Une alerte critique dont le délai expire est escaladée normalement, que le tri soit fait ou non.
6. Le bandeau disparaît quand le tri est enregistré ou quand il reste cinq alertes critiques ouvertes ou moins. Il revient si une nouvelle alerte critique dépasse encore le budget.

## 14.12 Cycle de vie d'une alerte

| État | Entrée | Effet |
|---|---|---|
| Levée | La règle se déclenche et aucune alerte n'est ouverte pour la même règle, le même objet et la même période | Propriétaire et délai fixés. Sinon l'alerte existante est mise à jour et compte une récurrence |
| Prise en charge | Le propriétaire l'ouvre | Le délai court toujours ; le temps de première réponse est noté |
| Différée | Motif et date de fin obligatoires | Délai en pause ; une alerte critique ne se diffère pas au-delà d'un délai sans approbateur |
| Escaladée | Délai dépassé | Le niveau supérieur est prévenu |
| Close | Issue choisie | Action faite, fausse alerte, risque accepté, erreur de donnée, doublon, remplacée |
| Revue | Chaque trimestre, par règle | Les règles peu utiles sont corrigées ou retirées |

- **Hystérésis.** Une alerte de seuil ne se ferme que si la mesure repasse le seuil avec une marge de 5 % (HYPOTHÈSE, SD-09), pour éviter les allers-retours.
- **Alerte close n'est pas travail terminé.** L'alerte peut se fermer quand l'ordre de travail est créé ; l'ordre, lui, continue.
- **Une alerte ne devient pas seule** un ordre, un dossier ou un constat : une personne ou une règle approuvée crée le lien, et il est tracé.
- **Période calme.** Un arrêt planifié ou une dérogation approuvée suspend les alertes concernées. La suspension est listée.
- **Deux mesures de qualité.** FL-24 donne la part suivie d'une action. La **précision vérifiée** vaut alertes confirmées ÷ (confirmées + non confirmées). Les issues inconnues sont comptées à part, jamais comme fausses alertes. Sous 50 % sur un trimestre (HYPOTHÈSE, SD-10), la règle part en revue.
- **Pannes manquées et usure annoncée (ARB-72).** Une panne manquée est une panne confirmée, sur un système suivi par une règle active, sans alerte dans le délai fixé. Une panne qu'aucune règle ne pouvait voir est « non mesurable », pas « manquée ». L'usure annoncée est comparée à l'usure constatée au remplacement. Le nombre de cas s'affiche toujours à côté du taux ; trop peu de cas donne « données insuffisantes ». Les données de démonstration ne comptent jamais.
- **Un fait, une alerte.** Si deux règles voient la même chose, la plus précise parle et l'autre s'ajoute comme preuve.
- **Pas de promesse prédictive** à l'écran, dans un rapport ou en vente tant que la précision vérifiée de la règle n'existe pas.

## 14.13 Les sept étapes d'un dossier de décision

| Étape | Contenu | Contrôle |
|---|---|---|
| 1. Déclencheur | La question en une phrase et sa fenêtre de temps | Alerte, écart, demande ou constat relié |
| 2. Preuves | Fiabilité, contexte, référence, contraintes dures (sécurité, pièces, engagement) | Une fiabilité basse limite la suite |
| 3. Options | Coût, délai, risque, conséquence ; hypothèses modifiables ; « ne pas décider maintenant » toujours présente | Force de recommandation plafonnée par la fiabilité |
| 4. Ressources | Pièces, créneau, personnes | Réservation ou attente affichée |
| 5. Approbation | Ligne tirée de la matrice de droits | Séparation des tâches |
| 6. Exécution | Ordre ou action, avec preuves | Le module concerné exécute |
| 7. Résultat | Coût et délai réels, constat, règle confirmée ou non | Alimente la revue et la précision vérifiée |

Un dossier sans motif, sans preuve ou sans approbateur est refusé : ce n'est pas un gestionnaire de tâches générique. La plateforme n'exécute jamais seule une action importante, comme retirer un véhicule, engager un achat ou clore une obligation.

**Fonctions avancées, après H1 :** registre des décisions pour le sponsor, brief mensuel limité aux quelques sujets à trancher, mémo de décision, comparaison d'options sur coût complet et sensibilité. La version simple, « réparer, reporter, remplacer ou ne rien faire » avec les coûts déjà connus, est en H1 (§13.7). Elles n'ont de valeur que si une personne de la direction tient la revue mensuelle.

---

# 15. Workflows, tâches et horloges

## 15.1 Procédures comme données versionnées

Chaque tenant peut définir ses propres procédures à partir de briques contrôlées : états, transitions, rôles, seuils, tâches, délais, escalades, notifications, justificatifs, signatures internes et règles de séparation des tâches.

Les définitions sont stockées sous forme déclarative, versionnées et validées par un administrateur tenant autorisé. Les workflows ne contiennent pas de scripts arbitraires exécutables.

## 15.2 Moteur interne de workflow

Le Workflow Engine est un sous-projet distinct du Rule Engine. Il doit traiter :

- machines à états et transitions autorisées ;
- approbation simple ou multi-niveaux ;
- délais, timers et relances ;
- escalade à un rôle ou à une personne ;
- réaffectation et délégation ;
- annulation, suspension et reprise ;
- séparation des tâches ;
- preuve de transition ;
- version de workflow attachée à l'instance.

Une instance démarrée sur la version V1 reste sur V1 après publication de V2. Toute migration d'instance est explicite, approuvée, testée et historisée.

## 15.3 Procédures types

Exemples configurables : demande d'achat, validation de carburant, réception de marchandise, maintenance, inspection, conformité documentaire, incident, dépense, sous-traitance, validation d'un rapport, approbation de risque et changement réglementaire interne.

## 15.4 Séparation des tâches

Les acteurs sont séparés selon la procédure : initiateur, responsable de prise en charge, demandeur de décision, approbateur, exécutant et vérificateur de résultat.

Les exceptions pour PME ou organisation à un seul administrateur doivent être explicites, limitées par niveau de risque, consignées et exclues des décisions qui exigent une approbation distincte en vertu d'une règle applicable ou d'une politique interne.

Un prestataire externe peut être enregistré comme exécutant d'une action sans compte applicatif, avec identité et justificatif appropriés. Cela ne lui donne aucun droit d'accès au tenant.

## 15.5 Contrôle tenant et approbation réglementaire

Un tenant peut personnaliser ses workflows, mais ne peut pas changer la source officielle, la portée ou le texte d'une obligation légale. Les règles réglementaires sont publiées par le Control Plane ; leur application au tenant est documentée et leur traitement opérationnel suit les processus tenant compatibles.

## 15.6 Contrôles obligatoires de chaque transition

- Enregistrer acteur, horodatage, ancien état, nouvel état, motif, note, preuves et `correlation_id`.
- N'afficher que les transitions permises ; le serveur les revérifie.
- Une transition refusée renvoie la liste lisible des conditions bloquantes.
- L'annulation est un chemin explicite. Elle émet des événements compensatoires (réservations et affectations libérées) et conserve les coûts engagés.
- Un dossier clos ne se rouvre que par un événement lié, avec motif et nouvelle preuve. La clôture d'origine reste visible.

Les machines à états de référence figurent à l'annexe D.

## 15.7 Horloges et calendriers

Chaque horloge définit son événement de départ, de pause et d'arrêt, son fuseau, son calendrier, le destinataire, l'escalade et la condition de clôture. Elle distingue le temps d'attente, l'attente de pièces, le travail actif et la vérification. Le calendrier ouvré est configurable par client : week-end, jours fériés fixes et jours fériés à date mobile, confirmés chaque année par une personne. Valeurs de départ du pack pays `DZ` : semaine commençant le dimanche, week-end vendredi et samedi (HYPOTHÈSE, SD-11). Elles sont confirmées avec chaque client avant le premier calcul de délai.

## 15.8 Catalogue d'automatisations

Toutes sont déterministes, idempotentes et relisent l'état courant avant d'agir.

| Automatisation | Déclencheur | Action | Garde-fou | Lot |
|---|---|---|---|---|
| Balayage du préventif | Chaque nuit, nouveau relevé | Trouve les échéances proches ou dépassées, propose un ordre | Ne retire jamais seul un actif du service | V1 |
| Propagation de clôture | Ordre clos | Coût, fin d'immobilisation, état, KPI | Transaction dans la Maintenance, suite asynchrone et sans doublon | V1 |
| Évaluation des seuils | Nouveau calcul de KPI | Alerte avec propriétaire et délai | Contrôle de qualité d'abord ; pas de doublon actif | V1 |
| Capture du retour | Alerte, décision ou action close | Demande l'issue, la cause et la donnée manquante | Question courte ; limitée aux règles choisies | V1 |
| Réservation de pièces | Ordre approuvé | Réserve, signale les ruptures | Atomique ; aucun stock négatif | V2 |
| Suggestion d'achat | Couverture sous le seuil | Propose une quantité | Approbation humaine | V2 |
| Performance fournisseur | Réception close | Délai, quantité, qualité face à la promesse | Livraisons partielles prises en compte | V2 |
| Préparation de mission | Avant répartition | Vérifie disponibilité, préventif critique, anomalie, document, qualification | Dérogation motivée ; certaines contraintes non dérogeables | V2 |
| Cycle d'écart | Réel publié | Pont, demandes d'explication, relance à 3 jours ouvrés de la clôture | Le réel ne change pas | V1B, V3 |
| Tests du journal | Lot validé publié | Exécute les tests dont les conditions sont réunies | Piste de revue, jamais une conclusion de fraude | V3 |
| Suivi des corrections d'audit | Échéance ou preuve reçue | Relance, escalade, file de nouveau test | Seul l'auditeur clôt | V3 |
| Rafraîchissement de prévision | Réel ou activité mis à jour | Avance l'horizon, signale un biais | Ne modifie jamais le budget approuvé | V3 |
| Calendrier fiscal | Règle publiée, échéance proche | Crée l'obligation, relance, mesure la préparation | Règles publiées et en vigueur seulement | V4 |

## 15.9 Cas d'exception à traiter explicitement

| Situation | Comportement exigé |
|---|---|
| Donnée ou dénominateur absent | « Pas encore de données » ou « non calculable », avec la donnée manquante et son propriétaire |
| Source périmée | Dernière heure connue et âge affichés ; recommandation dépendante du temps suspendue ; rapport marqué |
| Événement ou import en double | Aucun second ordre, mouvement, alerte ou écriture |
| Modification hors ligne en conflit | Les deux versions sont gardées ; une personne tranche pour un stock, une approbation, une finance ou la sécurité |
| Réception partielle | Reliquat ouvert ; la commande n'est pas déclarée reçue |
| Retard fournisseur | Date révisée avec source ; ordres et missions réévalués ; aucune substitution automatique |
| Mission annulée | Réservations libérées par événements compensatoires ; coûts engagés conservés |
| Ordre de travail rouvert | Clôture d'origine conservée ; événement lié ; seuls les indicateurs touchés sont recalculés |
| Fiabilité basse | Inspecter ou s'abstenir ; champs manquants affichés |
| Règle fiscale changée après préparation | Version d'origine conservée ; un réviseur décide de la correction |
| Intégration indisponible | Reprise espacée, puis file d'erreur ; saisie assistée possible ; rapprochement ensuite |
| IA absente ou peu sûre | Le parcours continue sans elle ; l'abstention est enregistrée |

---

# 16. Indicateurs, écarts, coûts et valeur

## 16.1 Contrat d'un indicateur

Tout KPI possède : identifiant, propriétaire, définition, formule, numérateur, dénominateur, unité, sens favorable, granularité, période, filtres, exclusions, sources, nature, version, règle de manque, règle d'arrondi, mode d'agrégation, cible éventuelle et jeu de référence calculé à la main. Un KPI qui ne peut pas être calculé renvoie `NOT_AVAILABLE` ou `INSUFFICIENT_DATA`, jamais zéro.

Un identifiant de KPI est unique dans toute la plateforme. Le catalogue complet figure à l'annexe B.

Trois règles complètent ce contrat. Une formule modifiée crée une version datée ; les anciens rapports gardent la leur. Un taux calculé sur trop peu de cas s'affiche « effectif insuffisant » : la source fixe ce minimum à cinq pannes pour FL-15. Une valeur configurée montre qui l'a saisie et quand.

**Registre commun (ARB-62).**

- Une seule définition par indicateur, pour tous les domaines. Aucun domaine ne garde un calcul à part : il apporte ses lignes, le registre porte la formule, la version, le responsable et la cible.
- Un indicateur se calcule à la lecture. Il est **figé avec toutes ses lignes**, comptées et écartées, quand un dossier ou un rapport le cite. Un chiffre figé ne sert qu'à ce qui l'a cité.
- Un changement qui peut modifier un résultat crée une version. L'unité, le sens favorable et les droits ne sont pas versionnés : les changer demande un autre code.
- Un chiffre partiel peut servir de preuve, avec sa réserve écrite.
- Seuls l'administrateur du client, la direction et le contrôle de gestion fixent une cible. Aucune n'est proposée. La première version n'en admet que pour FL-01, avec une décimale au plus. Rôles : HYPOTHÈSE jusqu'à l'accord du premier client (O-07).
- Deux devises ne s'additionnent jamais.

## 16.2 Descente obligatoire dans le détail

Chaque carte de KPI ouvre le même parcours, reproductible :

`valeur → tendance → comparaison → décomposition → enregistrements inclus et exclus → source et preuve → explication → décision ou action → résultat`

| Étape | Exigence |
|---|---|
| Valeur | Unité, période, sens favorable, nature, cible, fraîcheur, qualité, version de formule |
| Comparaison | Période précédente, cible, standard, budget d'origine ou enveloppe, avec propriétaire et version |
| Décomposition | Seulement par des ponts mathématiquement valides. Le résidu est affiché |
| Enregistrements | La liste exacte utilisée, avec « pourquoi inclus, pourquoi exclu » |
| Faits et hypothèses | Séparés à l'écran, avec auteur, date, base et confiance. Une **décomposition** est arithmétique, un **rapprochement** montre deux faits ensemble, une **cause** est une affirmation humaine à prouver |
| Explication | Confirmée, contestée ou laissée inconnue par le responsable. Elle ne modifie jamais la valeur |
| Action | Une tâche ou un dossier de décision, selon les droits |

Ponts admis : coût = activité, prix, usage, mix ; temps = planifié, file, attente, travail, vérification ; stock = besoin, présent, réservé, bloqué, entrant ; comptabilité = rapproché, non rapproché, décalage, mapping ; audit = risque, procédure, test, échantillon, preuve, constat.

## 16.3 Indicateurs du premier lot

Ces indicateurs répondent aux questions de départ : qu'est-ce qui est disponible, qu'est-ce qui est en retard, combien cela coûte, qu'est-ce qui se répète.

Le statut est donné **pour chaque identifiant**, selon les axes du §1.4.

| Question | KPI | Indicateur | Statut | Ce qu'il faut pour le livrer |
|---|---|---|---|---|
| Puis-je me fier au parc enregistré ? | AM-01 | Complétude du registre | H1 | Approuvé (O-10) |
| | AM-04 | Documents à jour | H1 | Approuvé (O-10) |
| | AM-05 | Fraîcheur de l'état | H1 | Approuvé (O-10) |
| Puis-je me fier aux données ? | DQ-01 | Fraîcheur des données | H1 | Limites réglées (SD-01) |
| | DQ-02 | Acceptation des imports | H1 | — |
| | DQ-03 | Plausibilité du compteur | H1 | Maximum quotidien par classe |
| | DQ-04 | Couverture des sources | H1 | — |
| | DQ-05 | Fiabilité de la preuve | H1 | — |
| Qu'est-ce qui est disponible ? | FL-01 | Disponibilité | H1 pour le total ; HYPOTHÈSE pour la ventilation planifié ou non | Accord du client sur O-03 pour retirer la marque |
| | FL-02 | Immobilisation non planifiée | H1, HYPOTHÈSE | Accord du client sur O-03 pour retirer la marque |
| L'entretien est-il fait à temps ? | FL-03 | Respect du préventif | H1 | Tolérance réglée par plan (O-03, SD-12) |
| | FL-04 | Préventif en retard | H1 | Tolérance réglée par plan (O-03, SD-12) |
| Que faut-il traiter ? | FL-05 | Anomalies ouvertes et âge | H1 | — |
| | FL-06 | Durée d'un ordre de travail | H1 | — |
| Les réparations tiennent-elles ? | FL-07 | Taux de réparation répétée | H1 | Code système renseigné |
| | FL-14 | Temps moyen de réparation | H1 | — (ARB-41) |
| | FL-15 | Temps moyen entre pannes | H1 | Effectif minimal atteint (SD-18) |
| Combien cela coûte-t-il ? | FL-08 | Coût par actif | H1 | — |
| | FL-09 | Coût par unité d'usage | H1 | — |
| | FL-20 | Coût d'immobilisation | H1, HYPOTHÈSE | Coût d'une journée d'arrêt saisi par le client |
| | DP-01 | Dépenses renseignées | H1 | Approuvé le 23/12/2026 (ARB-62) |
| Les décisions avancent-elles ? | DC-01 | Délai de décision | H1 | — |
| | DC-02 | Décisions ouvertes par âge | H1 | — |
| | DC-03 | Revues de résultat faites | H1 | — |

- **Un KPI OUVERT n'est ni calculé ni affiché.** L'écran dit « définition en attente » et cite la décision. Un KPI marqué HYPOTHÈSE est calculé et affiché avec sa marque.
- Un KPI PROPOSÉ non approuvé reste éteint.
- Un KPI du lot n'apparaît pour un client que si ses sources existent chez lui.
- Les autres KPI marqués V1 à l'annexe B, dont FL-24 (part d'alertes suivies d'une action), s'activent ensuite dans le même lot. Les KPI du contrôle de gestion léger sont listés au chapitre 26.

## 16.4 Définitions tranchées avant codage

L'analyse du catalogue source a révélé quatorze ambiguïtés. Chacune est tranchée par un arbitrage numéroté, que la signature du chapitre 43 rend définitif. Aucune n'est corrigée en silence. Un point reste une HYPOTHÈSE jusqu'à l'accord du client, O-03, et il ne touche que FL-01, FL-02 et FL-20, qui en dépend.

| ID | KPI | Lot | Problème de la source | Décision |
|---|---|---|---|---|
| ARB-38 | FL-01, FL-02 | V1 | Début (« déclaré indisponible ») et fin (« remis en service ») fixés, mais pas la journée partielle | Calcul en heures sur le calendrier du client, affichage en jours. HYPOTHÈSE : l'arrêt planifié qui déborde devient non planifié (O-03) |
| ARB-39 | FL-03, FL-04 | V1 | « 10 % ou 7 jours » sert à la fois de « bientôt dû » et de tolérance de retard | Deux paramètres par plan : **préavis** avant l'échéance, **tolérance** après. Usage : 10 % ; calendrier : 7 jours ; valeurs HYPOTHÈSE (SD-12) |
| ARB-40 | FL-09, FL-10 | V1 | Définis seulement au km | Variante par heure moteur pour les engins ; L/100 km et L/h ne sont jamais mélangés |
| ARB-41 | FL-14 | V1 | « Entrée atelier » n'est pas un état de l'ordre de travail | Début : premier passage de l'ordre à « En cours ». Fin : remise en service. L'attente de pièces est déduite. L'attente devant l'atelier est une autre mesure, jamais mêlée à FL-14 |
| ARB-42 | FL-22 | V1 | Comparaison à la classe sans seuil ni effectif minimal | Seuil et effectif minimal dans le pack sectoriel, confirmés par le client ; sinon `INSUFFICIENT_DATA` |
| ARB-43 | FL-24 | V1 | Nommé « taux de réussite » mais mesure « action faite » | Nom unique : « part d'alertes suivies d'une action ». La **précision vérifiée** est une autre mesure, publiée à côté (§14.12) |
| ARB-44 | CT-05, CT-06 | V1B | Rapport à un écart total qui peut être proche de zéro ou de signes opposés | Numérateur et dénominateur en valeurs absolues, ligne par ligne ; sous le plancher du contrôleur, « non calculable » |
| ARB-45 | CT-11, CT-19, CT-20 | V3 | CT-11 couvre déjà l'erreur et le biais | CT-11 par ligne ; CT-19 et CT-20 en sont les agrégats et ne sont pas recalculés ailleurs |
| ARB-46 | CT-17 | V3 | « Enveloppe − engagé + consommé » : signe ambigu | `enveloppe approuvée − (engagé + consommé)`. Positif : il reste de la marge. CT-17 ne fait pas partie de V1B |
| ARB-47 | MT-01, FL-07 | V1 | Quasi complémentaires | FL-07 fait foi. MT-01 s'affiche comme 100 % − FL-07, sans calcul propre |
| ARB-48 | INV-02, FL-17 | V2 | Même idée, périmètres différents | FL-17 pour les pièces critiques, INV-02 pour l'ensemble |
| ARB-49 | OPS-14, CT-08 | V2, V3 | Coût par unité défini deux fois | CT-08 fait foi ; OPS-14 en est une vue par mission, disponible avec CT-08 |
| ARB-50 | BK-09, TX-02 | V4 | Deux taux d'obligations à l'heure | TX-02 fait foi ; BK-09 est une vue en lecture seule |
| ARB-51 | TX-01 à TX-04, TX-07 | V4 | Source notée « calendrier BOOKS » | Source : calendrier du module Fiscalité |

## 16.5 Coûts

- Un coût est rattaché à une entité, une période, une catégorie, une source et une nature.
- Coût observé, réparti et estimé s'affichent séparément.
- Le coût d'immobilisation (FL-20) reste une estimation : jours × coût journalier fixé par la finance du client. Aucun coût journalier par défaut n'est fourni.
- Stockage en `NUMERIC` exact avec décimales et devise, jamais en `FLOAT`. La politique d'arrondi est documentée et n'intervient qu'à l'affichage ou à l'étape comptable qui l'exige.

**Fichier de dépenses (ARB-63).** Un seul fichier pour toute l'entreprise : date, poste, montant et devise, puis, si le client les connaît, équipement, site, contrat ou chantier, quantité, compteur et fournisseur.

- Une dépense ne se modifie ni ne s'efface. Elle s'annule avec un motif, et la bonne valeur est une nouvelle dépense.
- Un mois sans dépense affiche « aucune dépense renseignée », jamais zéro. Aucun total ne s'affiche sans dire quelle part est renseignée.
- Les salaires restent un montant global par lieu, contrat ou chantier, jamais par personne.
- Le budget et les stocks lisent ce fichier sans le modifier. Il ne passe aucune écriture.

**Coût des jours d'arrêt (ARB-65).** Chaque arrêt est découpé en neuf étapes, déduites des historiques sans rien faire saisir de plus : pas encore signalé, attendre le tri, attendre un ordre, attendre l'approbation, attendre l'atelier, attendre la pièce, réparer, vérifier et signer, remettre en service. La somme des étapes est le temps de l'arrêt.

- Le client donne le coût d'une journée de 24 heures, par classe ou par actif, à partir d'une date. Celui de l'actif l'emporte.
- Le temps sans coût saisi se dit « en attente de réglage ». Le temps dont la personne ne lit pas le coût se dit à part. Ni l'un ni l'autre ne vaut zéro.

## 16.6 Valeur nette et registre de valeur

La valeur est calculée par dossier et par période, jamais par signal, pour éviter les doubles comptes.

`V_nette = gains_arrêt_évité + gains_récurrents + autres_gains_validés − coût_action`

- Le coût de l'action est exclu du coût récurrent observé, puis compté une seule fois.
- Immobilisation évitée et gain d'exploitation ne comptent pas deux fois le même préjudice.
- Les fenêtres de référence et d'observation sont définies et comparables ; les chevauchements sont contrôlés.
- Un terme manquant rend le montant non calculable.
- L'effet opérationnel et le montant financier sont deux champs séparés.

`value_ledger` conserve type, montant, devise, période, formule, version, dossier, preuves, catégorie, exclusions, statut et approbateur.

## 16.7 Exemple de référence du pont d'écart

Cet exemple **fictif** vient de la source. Il sert de premier cas de test du calcul d'écart (S-10).

| Ligne | Calcul | DA | KPI |
|---|---|---:|---|
| Budget d'origine | 100 000 km × 0,32 L/km × 30 DA/L | 960 000 | Base |
| Budget à l'activité réelle | 110 000 km × 0,32 × 30 | 1 056 000 | Base |
| Coût réel | 36 300 L × 31 DA/L | 1 125 300 | — |
| Écart d'activité | 1 056 000 − 960 000 | 96 000 | CT-02 |
| Écart de prix | (31 − 30) × 36 300 | 36 300 | CT-03 |
| Écart d'usage | (36 300 − 35 200) × 30 | 33 000 | CT-04 |
| **Écart total** | 96 000 + 36 300 + 33 000 | **165 300** | CT-01 |

Un mois plus chargé n'est donc pas présenté comme un dépassement. Une ligne est signalée quand l'écart dépasse à la fois 10 % du budget d'origine et un plancher fixé par le contrôleur (HYPOTHÈSE, SD-25). L'écran peut montrer l'état technique des véhicules qui ont trop consommé, avec la mention « rapprochement à vérifier », jamais « cause ».

## 16.8 Rapports

Un rapport est une photographie des mêmes indicateurs, relue par une personne et envoyée à ceux qui ne se connectent pas.

| Étape | Qui | Règle |
|---|---|---|
| Produire | Système | Données publiées à cet instant ; une source périmée est annoncée en première page |
| Relire | Propriétaire du rapport | Peut commenter, ne change aucun nombre ; une erreur se corrige à la source |
| Approuver | Approbateur nommé | Aucun envoi avant approbation, si elle est requise |
| Diffuser | Système | Destinataires et portée ; PDF, tableur ou lien en lecture qui expire (30 jours par défaut, HYPOTHÈSE SD-13) |
| Archiver | Système | Empreinte ; une réédition crée une version, l'ancienne reste |

Chaque rapport dit ce qu'il n'est pas : un rapport de gestion n'est pas une opinion d'audit, un état d'obligations n'est pas un dépôt, une note fiscale n'est pas un conseil. Les 43 rapports de la source figurent à l'annexe K.

---

# 17. Modèles physiques M1 à M6 et VHI

**Horizon : H2, Gate 6**, sauf le §17.10, prévu en H1. Ces modèles ne conditionnent pas H1. Ils exigent des données N3 réelles et autorisées.

## 17.1 Positionnement

Les six familles historiques M1–M6 sont conservées dans la roadmap de la plateforme. Elles ne sont pas toutes nécessaires à H1 et ne sont pas présumées validées scientifiquement par leur simple présence dans le référentiel.

Chaque modèle est développé indépendamment, avec contrat de données, unités, compatibilité moteur/actif, paramètres sourcés, hypothèses, limites, calibration, tests, mesure des erreurs et mécanisme de désactivation. Le mode `SHADOW` précède toute utilisation influençant une décision opérationnelle.

## 17.2 M1 — Intégrité carburant, gasoil, siphonnage et CUSUM

### Finalité

Détecter des anomalies de bilan carburant et des écarts inexpliqués entre carburant ravitaillé, variation de réservoir, consommation ECU, missions et justificatifs d'achat. Séparer l'intégrité volumique de la qualité physico-chimique du gasoil.

### Sources possibles

- jauge ou sonde de niveau du réservoir ;
- sonde capacitive calibrée ;
- volume de ravitaillement et tickets de station ;
- compteur de consommation ECU / injecteurs ;
- distance, heures moteur, vitesse, contact et état de mission ;
- inclinaison, accélérations, géométrie de cuve et température si réellement mesurées.

### Bilan volumique

Pour une fenêtre temporelle alignée :

`V_retrait_mesure = V_debut + V_ravitaillement - V_fin`

`V_inexpliqué = V_retrait_mesure - V_consommé_ECU - V_tolérance`

Une valeur positive persistante est un écart à examiner, pas une preuve de siphonnage. Les ravitaillements, vidanges, transferts entre réservoirs et erreurs de mesure sont explicitement modélisés.

### Siphonnage brusque

Une chute de niveau à contact coupé peut ouvrir un signal si :

- le véhicule est réellement à l'arrêt ;
- les échantillons sont suffisamment rapprochés et stables ;
- la variation dépasse un seuil calibré pour le réservoir et la sonde ;
- les causes légitimes (ravitaillement inversé, pente, changement de capteur, maintenance) sont exclues ou marquées ;
- une preuve temporelle et géographique est disponible, si la géolocalisation existe.

Le seuil historique de 4 % est une HYPOTHÈSE à calibrer (SD-40), pas une constante universelle.

### Piquage lent / CUSUM-Page-Hinkley

Définir un résidu positif lorsque le retrait de carburant mesuré dépasse la consommation ECU attendue, après filtrage et alignement temporel :

`r_k = V_retrait_mesure_k - V_consommé_ECU_k - tolérance_k`

`S_k = max(0, S_(k-1) + r_k - delta)`

Le seuil d'alarme `h`, la dérive `delta`, la période d'échantillonnage et le bruit de sonde sont calibrés par type de réservoir, sonde, capacité et véhicule. Page-Hinkley peut être évalué comme variante pour détecter une dérive de moyenne persistante.

### Filtrage anti-ballottement

Le modèle peut combiner filtre médian, lissage temporel, stabilité au repos, inclinaison, accélération latérale/longitudinale et profil de route si les données existent. Aucun facteur topographique ne doit être injecté sans source fiable.

### Sortie autorisée

`FUEL_ANOMALY_SUSPECTED`, `FUEL_BALANCE_INCOMPLETE`, `FUEL_SENSOR_UNRELIABLE`, `FUEL_RECONCILED` ou `INSUFFICIENT_DATA`.

L'interface ne doit jamais produire `FRAUD_CONFIRMED` ni une accusation nominative à partir d'un score CUSUM. Toute qualification disciplinaire ou juridique exige une procédure humaine et des éléments complémentaires.

## 17.3 M2 — Dégradation de l'huile moteur et Arrhenius

### Finalité

Estimer une exposition thermique et mécanique équivalente de l'huile, en tenant compte du moteur, du lubrifiant, des heures, du ralenti, de la charge, du PTO et des conditions d'exploitation.

### Base physique

Le facteur d'accélération thermique peut utiliser une relation de type Arrhenius :

`AF(T) = exp[(Ea/R) × (1/T_ref - 1/T_oil)]`

Les températures sont en kelvins. `Ea`, `R`, `T_ref`, la nature du mécanisme et les paramètres doivent être sourcés et validés pour le couple moteur/lubrifiant. Le modèle calcule une exposition intégrée, pas une durée de vie universelle.

### Variables

- température d'huile mesurée si disponible ;
- régime, charge, heures moteur et temps de ralenti ;
- état PTO ;
- kilomètres parcourus ;
- qualité et référence du lubrifiant ;
- date et type de vidange ;
- dilution carburant, suies, eau ou analyse laboratoire si disponibles.

La température du liquide de refroidissement (`coolant_temp`) ne doit jamais être nommée ou traitée comme température d'huile. Toute approximation est étiquetée `ESTIMATED`, documentée et validée par famille moteur.

Les valeurs historiques d'équivalent ralenti (par exemple 35 km/h) et coefficients de charge ou climatiques restent `HYPOTHESIS` jusqu'à calibration.

### Sortie autorisée

`OIL_DEGRADATION_ESTIMATED`, `OIL_SERVICE_RECOMMENDED`, `OIL_ANALYSIS_REQUIRED` ou `INSUFFICIENT_DATA`. Une RUL en kilomètres n'est affichée qu'après validation de son erreur et de son domaine de validité.

## 17.4 M3 — Freinage et usure des garnitures / loi d'Archard

### Finalité

Évaluer l'exposition énergétique du système de freinage et, uniquement après calibration, estimer une usure de garniture.

### Étape 1 — Énergie estimée

Le bilan de l'énergie cinétique, du dénivelé, du frein moteur, du ralentisseur et des pertes peut fournir une estimation de l'énergie susceptible d'être dissipée par les freins de service. La masse, la pente, l'aérodynamique, le roulement, la répartition par essieu et les incertitudes doivent être traités.

Le GPS et l'altitude cartographique ne prouvent pas à eux seuls que l'énergie est dissipée dans les plaquettes. Le résultat initial est un indicateur d'exposition ou d'énergie estimée.

### Étape 2 — Modèle tribologique

La loi d'Archard classique relie le volume d'usure à la charge normale, à la distance de glissement, à la dureté et à un coefficient d'usure :

`V_usure = K × F_normale × distance_glissement / H`

Les paramètres `K` et `H`, les surfaces et le partage d'énergie doivent être propres au matériau et au système de freinage, puis calibrés à partir de mesures d'atelier. L'énergie cinématique seule n'est pas une implémentation complète de la loi d'Archard.

### Sortie autorisée

En première version : `BRAKE_ENERGY_EXPOSURE_ESTIMATED`. Après validation : `PAD_WEAR_ESTIMATED` et intervalle d'incertitude. Aucun millimétrage de plaquette ou `RUL` certifié n'est produit à partir du GPS seul.

## 17.5 M4 — Batterie, démarreur et alternateur

Le modèle distingue : tension au repos, tension minimum pendant une véritable fenêtre de cranking, courant de démarrage, durée de lancement, température, architecture électrique 12/24 V et données de charge alternateur.

Une estimation de résistance interne exige une mesure de courant exploitable :

`R_interne_estimee = (V_repos - V_crank_min) / I_demarrage`

La tension seule n'est pas un SOH complet. Une régression sur les démarrages récents est une hypothèse de tendance à valider sur séries réelles, pas une garantie de jours avant panne.

Sorties : `BATTERY_STARTING_ANOMALY`, `CHARGING_SYSTEM_ANOMALY`, `BATTERY_HEALTH_ESTIMATED` ou `INSUFFICIENT_DATA`. Historique vide ou incompatible = état inconnu, jamais SOH 100 %.

## 17.6 M5 — Refroidissement et résidu thermique EWMA

Le modèle estime une température attendue en fonction de paramètres propres au moteur et à son usage : charge, régime, vitesse, température ambiante, pente et état du refroidissement lorsque ces données existent.

`residual_t = T_coolant_measured - T_coolant_expected`

`EWMA_t = lambda × residual_t + (1-lambda) × EWMA_(t-1)`

Les paramètres, fenêtres et seuils sont calibrés par famille moteur, capteur et environnement. Les valeurs historiques telles que `lambda = 0.15`, `+7.5 °C` ou `-12 °C` sont des valeurs candidates, pas des constantes universelles.

Une dérive thermique déclenche une inspection ou un contrôle spécialisé ; elle ne diagnostique pas seule un joint de culasse, un radiateur colmaté, un thermostat ou une pompe à eau.

## 17.7 M6 — FAP, injection, filtration et qualité du gasoil

### FAP

L'estimation de charge de suie et de risque de colmatage exige des signaux réellement disponibles : pression différentielle, températures des gaz, données de charge, régénérations, statut des régénérations et codes défauts compatibles avec la motorisation.

### Injection et rendement spécifique

Une dérive de consommation doit être normalisée par régime, charge, mission, poids, pente, pneus, température, carburant et qualité des capteurs. Une consommation supérieure à la normale n'identifie pas à elle seule un injecteur défectueux. Le seuil historique de +7 % reste `PROPOSED` tant qu'il n'est pas calibré.

### Filtration et eau dans le gasoil

La détection d'eau exige un capteur Water-in-Fuel (WIF) ou une inspection documentée. La restriction du filtre exige un signal de pression différentielle ou une mesure d'atelier. Une anomalie de consommation ne prouve pas une contamination du carburant.

Sorties possibles : `DPF_REGENERATION_ANOMALY`, `DPF_RESTRICTION_SUSPECTED`, `INJECTION_EFFICIENCY_DEVIATION`, `WATER_IN_FUEL_DETECTED` si capteur validé, `FUEL_FILTER_RESTRICTION_SUSPECTED` ou `INSUFFICIENT_DATA`.

## 17.8 VHI — Vehicle / Asset Health Index

Le VHI est un indice agrégé d'état technique lorsque le type d'actif et les modèles sont pertinents. Il ne remplace pas les indicateurs par composant.

Le VHI doit exposer :

- composants pris en compte et composants inconnus ;
- poids et version de l'agrégation ;
- règles critiques non compensables ;
- couverture, fraîcheur, qualité et incertitude ;
- facteurs à l'origine de la variation ;
- données sources et modèles utilisés.

Un défaut critique validé ne peut être compensé par des sous-scores sains. Cependant un VHI agrégé ne peut pas, à lui seul, déclencher un blocage de sécurité. Le blocage doit dépendre d'une règle de sécurité explicite, sourcée, validée et révisable.

## 17.9 Gouvernance des modèles

Cycle de vie : `PROPOSED → RESEARCH → SHADOW → CALIBRATED → ACTIVE → SUSPENDED / RETIRED`.

Chaque modèle exige une fiche normée (annexe G), des données réelles représentatives, une base légale et un accord de partage lorsque nécessaire, une méthode de calibration, des jeux de validation séparés dans le temps, des métriques d'erreur, un seuil de désactivation et un rollback.

Des données synthétiques peuvent tester le code et les cas limites ; elles ne peuvent pas être présentées comme preuve de performance terrain.

## 17.10 Tendance d'usure sans boîtier (H1)

Ce calcul statistique part de mesures faites à la main (ARB-70). Ce n'est pas un modèle physique, et il n'est jamais appelé « durée de vie restante ».

- **Un seul calcul** pour toute pièce mesurée : pneu, plaquette, batterie ou autre.
- **Une fourchette, jamais un seul chiffre.** L'erreur de lecture de l'instrument y entre.
- **L'usage compté est celui de la pièce**, pas celui du véhicule : un pneu change de position ou de véhicule.
- **Un remplacement ou un rechapage ouvre une nouvelle série.** Une mesure qui se contredit arrête le calcul jusqu'à ce qu'une personne tranche.
- **Trois mesures au moins.** En dessous, « données insuffisantes ». Le réglage proposé est de quatre mesures et 90 % de confiance (HYPOTHÈSE, SD-43).
- **La limite vient du client.** Sans limite, seule la vitesse d'usure s'affiche.
- Une usure irrégulière propose un contrôle ; elle ne nomme pas la cause. Le calcul ne crée aucun ordre de travail.
- Chaque période annoncée est gardée, puis comparée au remplacement réel (§14.12).

| Modèle | Version utile sans boîtier, en H1 |
|---|---|
| M1 Carburant | Règles sur les pleins, puis cumul des écarts entre deux pleins complets, d'abord en observation |
| M2 Huile | Échéance en km, en heures ou en jours ; appoints plus fréquents qu'avant |
| M3 Freins | Épaisseur mesurée, puis tendance d'usure |
| M4 Batterie | Test d'atelier comparé à la limite du client, puis tendance |
| M5 Refroidissement | Anomalie et contrôle à l'inspection |
| M6 Filtre à particules | Anomalie et panne répétée |

---

# 18. Place de l'automatisation et de l'IA

| Capacité | H1 | Plus tard, sous conditions |
|---|---|---|
| Règles déterministes | Échéances, gardes d'état, formules, rapprochements, alertes, horloges | Version, date d'effet, cas de test, propriétaire |
| Réaction à un événement | Création de tâche, alerte ou lien, idempotente | Vérifie l'état courant avant d'agir |
| Optimisation | Choix manuel avec contraintes visibles ; aucune promesse d'optimum | Objectif, contraintes, alternatives et motif de dérogation affichés |
| Prévision statistique | Projection simple et transparente si l'historique suffit | Comparaison à une référence simple, intervalles, biais mesuré |
| Apprentissage automatique | Non requis | Issues étiquetées, évaluation séparée, dérive, mode `SHADOW`, retour arrière |
| IA générative locale | Non livrée | Brouillon cité et marqué, validé par une personne ; licence du modèle revue |

**Interdits permanents.** Aucune IA ne publie une règle légale, ne signe une décision, ne dépose une déclaration, ne passe une écriture, ne note un conducteur, n'émet une opinion d'audit, ne conclut à une fraude et ne modifie une donnée de référence.

L'absence de GPU ou de modèle ne bloque aucune fonction déterministe.

Avant tout modèle visible par un client, une fiche de gouvernance est approuvée : usage prévu, propriétaire, données, évaluation, seuil d'abstention, revue humaine et retour arrière (O-30, annexe G).

---

# PARTIE IV — MODULES MÉTIER

# 19. Cadre commun à tous les modules

## 19.1 Carte de propriété des données

| Module | Possède | Lu par | Lot |
|---|---|---|---|
| **Commercial** (commun, §19.5) | Clients, fournisseurs, contrats et chantiers | Tous | H1 |
| **Actifs** | Identité, identifiants, classe, cycle de vie, affectation, documents, relevés de compteur, dépenses, pneus et chenilles | Tous | V1 |
| **Maintenance** | Anomalie, inspection, plan, ordre de travail, temps, constat, vérification, remise en service, coût d'une journée d'arrêt | Actifs, Stocks, Opérations, Comptabilité, Gestion, Audit | V1 |
| **Contrôle de gestion** | Définitions de KPI dont il est responsable, standards, cibles, budgets, enveloppes, clés, prévisions, écarts, explications | Tous | V1B (chapitre 26), V3 complet ; marge observée, budget et trésorerie en H1 (§3.4) |
| **Stocks** | Article, compatibilité, mouvement, réservation, sortie, demande, commande, réception, comptage, conditions et performance d'un fournisseur | Maintenance, Opérations, Comptabilité, Gestion, Audit | V2 ; aide à la décision en H1 (§3.4) |
| **Opérations** | Mission, planning, affectation, exécution, confirmation, activité, écart d'exécution, projet, distances calculées | Actifs, Stocks, Gestion, Audit | V2 ; aide à la décision en H1 (§3.4) |
| **Comptabilité** | Lots importés, copie de travail du journal, mapping, tests, rapprochements, clôture | Gestion, Fiscalité, Audit | V3 |
| **Audit** | Mission d'audit, risque, contrôle, instantané, échantillon, test, constat, réponse, nouveau test | Modules sources, pour les actions | V3 |
| **Fiscalité** | Applicabilité, obligation, dossier de calcul, reçu de dépôt, preuve de paiement | Comptabilité en lecture, Gestion, Audit | V4 |

Les règles fiscales et légales publiées vivent dans le registre réglementaire partagé (§14.8).

**Recouvrements tranchés.** Deux équipes ne doivent jamais construire deux fois le même enregistrement.

| Recouvrement apparent | Décision |
|---|---|
| État de l'actif et condition technique | Actifs : identité, portée, cycle de vie, état affiché. Maintenance : condition, inspection, interventions |
| Pièce de maintenance et stock | Maintenance : besoin et compatibilité technique. Stocks : article, quantité, réservation, sortie |
| KPI d'exploitation et de gestion | Opérations : mesures et écarts d'exploitation. Gestion : budget, standard, lecture économique |
| Réel comptable et réel de gestion | Comptabilité : réel et instantanés. Gestion : mapping budgétaire et écarts |
| Calendrier comptable et fiscal | Fiscalité : obligation et échéance. Comptabilité : affichage |
| Tests du journal en Comptabilité et en Audit | Bibliothèque commune, exécutions séparées (ARB-33) |
| Constat d'audit et tâche corrective | Audit : constat et validation. Module d'origine : exécution. Service de tâches : échéance |
| Alerte, constat et écart d'exploitation | Trois objets distincts, reliés, jamais convertis en silence |
| Dossier de décision | Un seul moteur, avec module et enregistrement d'origine |
| Fournisseur, client, contrat, chantier | Une seule fiche, commune à tous les domaines (§19.5). Les Stocks et les Opérations la citent, sans copie |
| Dépense, budget et comptabilité | La dépense est un fait saisi une fois. Le budget la lit ; la comptabilité du client reste la source légale |
| Rapport et documents | Services communs ; le module garde la donnée et le sens du document |

## 19.2 Règles communes

- Tout enregistrement modifiable porte `tenant_id`, portée d'organisation, auteur et dates, version, statut et historique.
- Les événements sont publiés après la transaction, par l'outbox. La liste figure à l'annexe C.
- La suppression n'existe pas pour un objet métier engagé : on annule, on corrige ou on archive.

## 19.3 Contrat d'écran

| Écran | Contenu obligatoire |
|---|---|
| Accueil de module | « En attente de vous », KPI principaux, sources périmées, alertes urgentes, décisions ouvertes, tâches. Pas un mur de chiffres |
| Liste | Recherche et filtres dans la portée, tri, pagination, état, propriétaire, échéance, fraîcheur, vues enregistrées, export contrôlé |
| Fiche | Identifiant stable, statut, propriétaire, portée, chronologie, objets liés, preuves, commentaires, transitions permises, lignage |
| Action | État actuel, transitions possibles, champs requis, approbateur, horloge, motif |
| Saisie mobile | Une tâche à la fois, grandes zones tactiles, peu de frappe, photo, brouillon local, état de synchronisation, conflit |
| Rapport | Produit par le système, relu, approuvé, distribué dans la portée, avec date de coupure et empreinte. Le relecteur ne modifie pas une valeur calculée |
| Lien invité | Une seule demande, expirant, sans navigation vers le reste du client |

Les états vide, erreur, périmé, sans droit et hors ligne sont conçus pour chaque écran. Les codes d'écran cités dans les chapitres suivants (`S-FL-…`, `S-OP-…`) sont conservés de la source pour la traçabilité ; le menu visible suit le chapitre 31. L'index des 112 écrans figure à l'annexe L, la grammaire commune au §31.8.

## 19.4 Socle commun de tests d'un module

1. Chaque rôle voit le bon accueil et n'atteint pas un nœud hors de sa portée par URL, API, export ou job.
2. Créer ou importer, vérifier champs requis, unicité, identifiant, chronologie et provenance.
3. Parcours nominal, puis rejeté, annulé, en retard et rouvert.
4. Même événement livré deux fois : aucun doublon en aval.
5. Chaque KPI livré : jeu connu, exclusions, version et réconciliation avec les lignes sources.
6. Dénominateur absent, source périmée, preuve incomplète, valeur estimée ou répartie : jamais de faux zéro ni de faux vert.
7. Explication d'un KPI défavorable : faits, hypothèses, contrôlabilité, preuve, confiance, action et revue restent séparés.
8. Saisie hors ligne : double envoi, désordre, modification concurrente.

## 19.5 Clients, fournisseurs, contrats et chantiers

Fiches communes à tous les domaines (ARB-64). Ce n'est pas une gestion commerciale : ni devis, ni facture, ni échéance calculée.

- **Contrat et chantier sont le même objet.** Tout s'y rattache de la même façon.
- **Le code est unique chez le client et ne change pas**, car les fichiers et les dépenses le citent. Une dépense rejoint sa fiche par ce code. Un code sans fiche donne un avertissement.
- Ce qui n'est pas dit s'affiche « non renseigné ». Une fin absente n'est jamais « sans fin ».
- Une fiche ne s'efface pas. Fermée, elle reste lisible, ne change plus et n'ouvre plus de dossier.
- **Confirmation.** Une personne qui n'a ni écrit ni importé la fiche la compare au document signé. Tout changement de contenu annule la confirmation. Fiche confirmée : fiabilité moyenne ; sinon, basse.
- **Une fiche de tiers ne garde que son code, son nom et ses rôles** : ni téléphone, ni adresse, ni numéro fiscal (§29.7).

---

# 20. Actifs

**Mission.** Un registre unique qui répond à trois questions : quels actifs existent, où sont-ils et qui en répond, sont-ils disponibles ? **Lot V1.**

**Possède :** Asset, AssetClass, AssetIdentifier, AssetLifecycle, AssetLocation, AssetAssignment, AssetDocument, AssetValuationReference, MeterReading, AssetMovement. Les entités source `VehicleStateTransition` et `AssetStateProjection` deviennent l'historique et l'état courant du jumeau DT-1 (ARB-06).

**Ne possède pas :** diagnostic et ordres de travail, exécution de mission, stocks, écritures comptables.

**Adaptation multi-activité.** Un actif est un véhicule, un engin, une machine, un équipement ou une installation. Sa classe fixe son compteur (km, heures, cycles ou aucun), ses documents requis et ses systèmes techniques. Le châssis et l'immatriculation sont des types d'identifiant, pas des colonnes obligatoires.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Responsable de parc | Lire le parc de sa portée, proposer une affectation, approuver un transfert délégué | Modifier un relevé passé hors correction, lever une retenue de sécurité, saisir une écriture |
| Administrateur des actifs | Créer, importer, classer, traiter les doublons, gérer les documents | Approuver seul sa fusion d'identités à risque, sortir un actif sans autorisation distincte |
| Conducteur ou opérateur | Voir son actif, signaler, faire le contrôle avant usage, relever le compteur | Modifier identité, propriété, classe, valeur ou cycle de vie |
| Direction, contrôleur | Lire les KPI de sa portée, approuver remplacement ou valeur selon la matrice | Réécrire un fait par l'écran KPI |
| Auditeur | Lire l'état figé à une date et l'historique | Modifier |

| Écran | Exigence clé |
|---|---|
| Portefeuille (S-FL-02, S-FL-03) | Création, import avec aperçu, détection de doublon, liste des champs manquants |
| Fiche et cycle de vie (S-FL-03) | Cycle de vie et disponibilité séparés |
| Localisation et affectation (S-FL-02, S-FL-03) | Fraîcheur de la position affichée ; aucun GPS supposé en N0 et N1 |
| Documents (S-FL-09) | Expiration, source, propriétaire, prochaine action ; « expiré » distinct de « absent » |
| Performance (S-FL-01, S-FL-03) | Disponibilité, inactivité, coût d'usage, reliés aux enregistrements |

**Flux.** Créer ou importer → valider l'identité → rattacher à l'entité juridique et à la portée → activer → affecter → suivre l'état par événements → rapprocher périodiquement le registre. La sortie exige rôle autorisé, date, motif, référence de valeur si besoin, et aucun ordre de travail ou mission ouvert.

**Périmètre minimal :** import et registre, unicité d'identité, dépôt et classe, cycle de vie et disponibilité, expiration des documents, mise à jour manuelle avec source et fraîcheur, jours d'inactivité, liens de coût.

**Automatisations H1 :** candidats doublons, champs requis, rappels d'expiration, tâches de fraîcheur, relevé manquant ou saut de compteur invraisemblable mis en revue.

**Différé :** suivi en temps réel avancé, remplacement prédictif, valeur résiduelle, consolidation entre sociétés.

**Tests propres :** un doublon de châssis ou d'immatriculation est présenté, jamais fusionné ; un transfert ne modifie pas le cycle de vie ; la sortie est bloquée si un travail est ouvert ; une source périmée ne fait supposer ni position, ni aptitude au service.

**Ajouts de l'édition 8.** Le jour de sortie dit par le client fixe la fin du suivi (§11.6). Les Actifs portent le fichier de dépenses (§16.5), puis les pneus et les chenilles suivis un par un : numéro, position, pose, dépose, profondeur, permutation, rechapage. Le passeport de l'équipement est PROPOSÉ (ARB-75).

**KPI :** FL-01, 02, 08, 09, 10, 11, 21 ; AM-01 à AM-05 (statut au §16.3). **Alertes :** P0-DOC-01 à 03, P0-FUL-01 et 02, DQ-ODO-01 et 02, DQ-SRC-01.

---

# 21. Maintenance

**Mission.** Gérer le préventif et le correctif, de l'anomalie à la remise en service, et conserver l'historique technique. **Lot V1.**

**Possède :** Defect, Inspection, ServicePlan, MaintenanceTask, WorkOrder, WorkOrderOperation, LabourEntry, RepairFinding, VerificationChecklist, MaintenanceCostDetail, TechnicalRelease, DowntimeEvent, PartRequirement, WorkOrderStatusHistory.

**Ne possède pas :** soldes de stock et commandes, identité de l'actif, engagement de mission, écritures.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Conducteur, opérateur | Signaler avec photo, gravité, lieu, compteur ; suivre l'état de son actif | Abaisser une gravité de sécurité, clore, remettre en service |
| Technicien | Démarrer, suspendre, saisir temps, pièces, mesures et constats ; proposer la fin | Approuver sa propre remise en service, modifier en silence un diagnostic approuvé |
| Chef d'atelier | Trier, prioriser, affecter, planifier, envoyer en vérification | Clore sans preuve obligatoire, approuver son travail de forte valeur si la séparation s'applique |
| Responsable de parc | Voir tout son périmètre, accepter un report justifié, ouvrir un dossier de décision | Contourner une retenue critique sans dérogation enregistrée |
| Magasinier | Réserver, sortir, reprendre ; informer l'ordre de travail | Modifier le diagnostic |
| Contrôleur | Lire coûts réels et estimés, fixer le coût journalier d'immobilisation | Modifier une preuve, remettre en service |
| Auditeur | Lire transitions et preuves | Modifier |

| Écran | Exigence clé |
|---|---|
| Signalement et inspection (S-FL-07, S-FL-19) | Hors ligne, gravité obligatoire, doublons suggérés |
| Tableau d'atelier (S-FL-05) | État, priorité, propriétaire, échéance, blocage, ancienneté, attente de pièces |
| Ordre de travail (S-FL-06) | Diagnostic, tâches, temps, pièces, approbations, preuves avant et après, remise en service |
| Plan préventif (S-FL-04) | Calendrier, distance ou heures ; première échéance atteinte ; calcul visible |
| Capacité atelier (S-FL-05, S-FL-15) | Charge d'équipe ; jamais de note individuelle |
| Fiabilité (S-FL-01, S-FL-10) | Du KPI à l'actif, au système, à l'ordre, au constat, à la pièce |

**Flux.** États de l'ordre de travail : Proposé → Approuvé → En attente de pièces → En cours → À vérifier → Clos, plus Annulé avec motif. Une vérification échouée renvoie en cours, avec motif et historique conservé.

**Pièces sans module Stocks (V1).** Le besoin de pièce est saisi dans l'ordre de travail, avec désignation, quantité, coût, fournisseur et justificatif. Il est marqué « approvisionnement manuel ». Il ne crée aucun faux stock. À l'arrivée du module Stocks, il devient une réservation.

**Calcul des échéances.** Un plan peut combiner distance, heures moteur et calendrier ; la première échéance atteinte compte. En N0 et N1, la date est projetée à partir du dernier relevé et de l'usage quotidien moyen, et l'écran le dit. En N2 et N3, le compteur est mesuré. Un relevé absent ne vaut jamais zéro. Les plans du client font foi au départ ; aucune bibliothèque constructeur n'est promise.

**Clôture d'un ordre : cinq éléments.** Main-d'œuvre, pièces ou « non requises », photo après, constat avec cause, remise en service signée. Chaque type de travail peut en exiger d'autres. Un ordre clos sans preuve requise lève `P0-WO-02`.

**Limites d'inspection (ARB-34).** Une mesure saisie par un technicien (usure de frein, pression, profondeur de pneu) est comparée à la limite fixée par le client. Au-delà, l'alerte est critique. Aucune limite n'est fournie par défaut sans source.

**Périmètre minimal :** anomalies, liste d'inspection, plan d'entretien, compteurs manuels, cycle complet de l'ordre de travail, temps, besoin de pièce manuel, preuves, vérification, coûts, disponibilité.

**Automatisations H1 :** échéance = premier seuil atteint ; anomalie critique = revue immédiate et blocage possible de l'usage ; horloges séparées (file, pièces, travail, vérification) ; contrôle de récidive à 30 jours ; la clôture publie coût, temps, fin d'immobilisation et revue.

**Différé :** alertes sur capteurs (P1), durée de vie restante, ordonnancement optimisé, diagnostic par IA.

**Tests propres :** clôture refusée sans temps, pièces ou mention « non requises », photo après, constat et signature de remise en service ; l'attente de pièces est exclue de FL-14 ; une réparation répétée sous 30 jours est liée à la précédente mais reste un dossier distinct ; le conducteur ne peut pas abaisser la gravité.

**Ajouts de l'édition 8.** Neuf étapes d'un arrêt et leur coût (§16.5). Le temps passé par un technicien est réservé (§29.7). La remise en service signée dit que l'actif a été vu, pas qu'il est disponible : seul l'arrêt terminé le dit. Prévus ensuite : système touché, inspections mesurées, remplacement de pièce avec sa garantie, état par système sans aucun score.

**KPI :** FL-03 à 07, 12 à 15, 20, 22 à 24 ; MT-01 à MT-05 PROPOSÉS. **Alertes :** P0-PM-01 et 02, P0-INS-02 et 03, P0-DEF-01, P0-WO-01 et 02, P2-REP-01, P2-COS-01 ; règles P1 en H2.

---

# 22. Stocks et approvisionnements

**Mission.** Savoir ce qui est présent, réservé, disponible et attendu ; servir les besoins et maîtriser les achats. **Lot V2**, précédé en H1 d'une aide à la décision limitée (§3.4).

**Possède :** Item, ItemCompatibility, StockLocation, StockLot ou Serial, StockMovement (registre immuable), StockBalanceProjection, Reservation, Issue, Return, Requisition, PurchaseOrder, Receipt, SupplierPerformanceRecord, CycleCount, ReorderParameter, SupplierQuote.

**Ne possède pas :** la fiche du fournisseur (§19.5), le besoin technique (Maintenance), la facture comptabilisée (Comptabilité), l'interprétation de l'écart (Gestion).

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Magasinier | Recevoir, sortir, reprendre, compter, réserver sur demande autorisée | Approuver son ajustement au-delà de la tolérance, approuver son achat |
| Acheteur | Comparer, proposer une commande, suivre les dates promises | Émettre au-delà du seuil sans approbation, contourner la compatibilité |
| Responsable des stocks | Proposer seuils et couverture, autoriser un transfert | Réécrire l'historique d'un KPI en changeant un paramètre |
| Technicien, planificateur | Demander une pièce ou un substitut motivé | Sortir du stock sans rôle de magasin |
| Contrôleur, comptable | Lire mouvements, rapprochements, écarts de prix | Modifier quantité ou registre |
| Responsable des opérations | Voir les risques sur ses missions, demander une replanification | Modifier un solde |

| Écran | Exigence clé |
|---|---|
| Article et compatibilité (S-FL-11) | Compatibilité datée ; une ressemblance de texte n'est pas une preuve |
| Vue des stocks (S-FL-11, S-OP-01) | Disponible = présent − réservé − bloqué ; entrant à part |
| Réservation et sortie (S-FL-11, S-FL-19) | Réservation atomique |
| Demande et achat (S-FL-12, S-OP-04, S-OP-07) | Matrice d'approbation, devis, date promise |
| Réception et facture (S-FL-11, S-OP-07) | Réception partielle, reliquat, écart ; aucune écriture automatique |
| Comptage (S-OP-05, S-OP-06) | Comptage à l'aveugle possible, motif, approbation |

**Flux.** Besoin → contrôle du disponible → réservation ou rupture → demande et devis → approbation → commande → réception partielle ou totale → mouvement → sortie → retour ou ajustement. Un comptage crée une **proposition** d'ajustement.

**Périmètre minimal :** import des articles, sites et emplacements, registre des mouvements, réception et sortie manuelles, réservation depuis l'ordre de travail, liste des ruptures, suggestion simple de réapprovisionnement, ajustement approuvé, lien vers la fiche commune du fournisseur (§19.5).

**Automatisations :** réservation atomique, couverture, rupture selon délai et marge, date promise, reliquat, file d'écarts de facture.

**Différé :** optimisation multi-sites, code-barres à grande échelle, achat automatique, prévision statistique, portail fournisseur.

**Tests propres :** deux ordres concurrents ne réservent pas la même unité ; une réception partielle laisse le reliquat ouvert ; un écart de comptage exige une approbation indépendante au-delà de la tolérance ; un retard fournisseur montre les ordres et missions touchés ; les conversions d'unité sont testées.
**Rupture : jusqu'où y croire.** La couverture prévue est comparée au délai de la prochaine livraison. Le résultat est une liste et un intervalle, pas une prévision exacte. Un article avec moins de six mois d'historique, ou compté irrégulièrement, n'est pas projeté. Si le stock est tenu sur un tableur compté deux fois par an, le premier mois est un travail de données, pas d'analyse.

**KPI :** FL-16 à 19, OP-01 à 05 ; INV-01 à INV-06 PROPOSÉS. Un taux d'ajustement ne permet pas de conclure à un vol. **Alertes :** P0-STK-01 et 02, OP-STK-01, OP-EXC-01, OP-CNT-01, OP-SUP-01.

---

# 23. Opérations et ressources

**Mission.** Planifier, affecter, répartir et suivre missions, chantiers et ressources ; enregistrer l'exécution et les motifs d'écart. **Lot V2**, précédé en H1 d'une aide à la décision limitée (§3.4).

> La gestion complète des missions est une extension PROPOSÉE par la source, pas une spécification validée. Elle doit être confirmée par un client pilote.

**Possède :** Mission, MissionStop, Assignment, Schedule, Dispatch, ExecutionEvent, DelayReason, ServiceConfirmation, ActivityDriver, CapacityPlan, WorkQueue, ProjectBaseline, ProjectProgress, QualificationRegister (portée limitée), OperationalDeviation.

**Ne possède pas :** registre des actifs, diagnostic, soldes, écritures, budgets et standards.

**Adaptation sectorielle.** Transport : tournée et livraison. Logistique : commande, préparation, expédition. BTPH : chantier, rotation, heures d'engin. Le même objet « mission » porte l'unité d'activité du secteur.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Responsable des opérations | Approuver les plans, traiter les écarts, réaffecter dans sa délégation | Lever un blocage de sécurité ou de qualification |
| Planificateur | Planifier, réserver, répartir, réaffecter dans son site | Décider seul d'un changement de promesse client ou d'un coût important |
| Conducteur, opérateur terrain | Accepter, démarrer, jalonner, signaler un blocage, joindre une preuve, contester un motif | Modifier promesse, prix ou sa qualification |
| Chef de dépôt ou de chantier | Équilibrer la charge d'équipe, valider une cause locale | Classer des personnes, voir des données RH sensibles |
| Client destinataire (invité) | Confirmer ou contester quantité et heure | Voir autre chose que sa confirmation |
| Contrôleur | Lire coûts et activité | Modifier l'exécution |

| Écran | Statut | Exigence clé |
|---|---|---|
| Planning (O-PLN-01) | PROPOSÉ | Conflits, capacité, comparaison de scénarios |
| Affectation (O-ASSIGN-01) | PROPOSÉ | Blocages distincts des avertissements, raison d'indisponibilité |
| Terrain (O-FIELD-01) | PROPOSÉ | Hors ligne, peu de gestes, preuve de service |
| Suivi d'exécution (O-EXEC-01) | PROPOSÉ | Prévu contre réel ; attente, trajet, chargement, service, client, externe |
| Capacité (S-OP-08, O-CAP-01) | À confirmer | Niveau équipe ou site |
| Performance (S-OP-02, S-OP-03, S-OP-11) | Source | Service, coût, utilisation, à vide |

**Flux.** Brouillon → Planifiée → Ressources réservées → Répartie → En cours → Terminée, Retardée ou Annulée. La répartition contrôle disponibilité, retenue, qualification, capacité et documents.

**Périmètre minimal :** création et import de missions, tableau de planification simple, affectation, contrôle de préparation, répartition, exécution mobile avec preuve, horodatages et motifs, annulation, ponctualité, export de l'activité.

**Automatisations :** contrôle de préparation, demande de motif au retard, libération des réservations à l'annulation, publication de l'activité réelle.

**Différé :** routage automatique, TMS avancé, heure d'arrivée prédite, toute analyse individuelle de performance.

**Tests propres :** répartition bloquée si l'actif est indisponible ou porte une anomalie critique, sauf exception autorisée ; un motif de retard n'est jamais déduit du seul GPS ; le taux de service suit la fenêtre et la quantité du contrat.
**Capacité et qualifications : réservé à un client partenaire.** Ces écrans touchent des données d'employés. Ils se limitent à la charge par équipe et à l'échéance des qualifications par rôle. Les noms ne s'ouvrent que pour le responsable qui planifie, avec trace de la consultation. Ni localisation des personnes, ni mesure individuelle, ni classement. Le client décide des qualifications exigées ; la plateforme ne dit pas ce que la loi impose.

**KPI :** OP-06 à 09 ; OPS-10 à OPS-15 PROPOSÉS. **Alertes :** P0-CNF-01, OP-KPI-01, OP-CAP-01, OP-QAL-01, OP-PRJ-01.

---

# 24. Comptabilité et finance

**Mission.** Importer, contrôler, rapprocher et préparer la clôture, avec une traçabilité complète. **Lot V3.**

> Le logiciel comptable du client reste la source légale des écritures. NextTransit ne passe et ne modifie aucune écriture externe.

**Possède :** AccountingClientProfile, ImportBatch, SourceFileArchive, TransformationLog, JournalDatasetSnapshot, JournalEntry et JournalLine (copie en lecture), ChartOfAccountsMapping, ThirdPartyMapping, TrialBalance, SubledgerSnapshot, JournalTestRun, AccountingException, ReconciliationRun, CloseChecklist, FinancialPeriod, FinancialEvidence.

**Ne possède pas :** règles et obligations fiscales, budgets et standards, conclusions d'audit.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Comptable | Importer, mapper, tester, qualifier les exceptions | Modifier une ligne source, approuver seul un mapping ou une clôture à double contrôle |
| Responsable comptable | Répartir, approuver mappings et listes, escalader | Écraser une source, remplacer le jugement du réviseur |
| Associé, approbateur | Approuver ou renvoyer avec motif | Corriger une donnée hors du flux tracé |
| Contact client (invité) | Déposer les pièces demandées, répondre | Voir un autre dossier, le journal ou les tests |
| Contrôleur | Lire les périodes approuvées | Modifier un import |
| Auditeur | Lire instantanés et preuves | Modifier |

| Écran | Exigence clé |
|---|---|
| Import (S-BK-04) | Original immuable, aperçu par ligne, validation bloquante ou d'avertissement |
| Tests du journal (S-BK-05) | Ligne source, version du test, gravité, décision, réviseur |
| Rapprochement (S-BK-13) | Deux totaux, lignes non rapprochées, tolérance, aucun écrasement |
| Liste de clôture (S-BK-03) | Pièces, tests, exceptions, signature |
| Réel financier (S-BK-14, S-CT-07) | Comptabilisé, estimé et réparti séparés |
| Instantané (S-BK-03, S-AU-02) | Empreinte, date, versions, complétude |

**Bibliothèque de tests du journal**

| Test | Objet | Condition |
|---|---|---|
| T1 | Débit différent du crédit | Journal importé |
| T2 | Doublons candidats et trous de numérotation | Journal importé |
| T3 | Écriture hors période, jour non ouvré, après clôture | Calendrier du client |
| T4 | Compte peu plausible pour un tiers ou un processus | Mapping SCF validé |
| T5 | Écart entre auxiliaire et compte collectif | Auxiliaires et balance |
| T6 | Écart entre opérations et comptabilité | Données des modules et journal ; utilisé par l'Audit (AU-12) |
| T7 | Séparation des tâches : une même personne crée et approuve, ou cumule des rôles incompatibles | Journaux de droits et d'approbation ; couples de rôles fixés avec le client ; exécuté par l'Audit |
| T8 | Montants inhabituels : ronds, juste sous un seuil, extrêmes | Seuils d'approbation, historique |

Les tests qui dépendent du mapping sont bloqués sous 95 % de couverture SCF, avec explication. Un jour non ouvré se lit dans le calendrier du client, pas dans un week-end supposé. Le mapping SCF exige la validation d'un comptable qualifié en Algérie.

Réglages par défaut de la source, tous HYPOTHÈSE : T1 tolérance nulle ; T2 fenêtre de 5 jours ; T6 écart au-delà de 2 % du total de la période ou d'un plancher ; T8 à moins de 5 % sous une limite d'approbation ou au-delà de 3 écarts types. T1 à T3 viennent en premier. T4, T5, T7 et T8 demandent des données supplémentaires, T6 les données d'exploitation du même client.

**Ce qu'un test ne dit pas.** T1 ne dit pas si le montant est juste. T2 prend un loyer mensuel pour un doublon. T8 trouve des montants à regarder, pas une fraude. L'écran écrit le test, la règle et les valeurs, jamais « erreur » ni « fraude ». Une nouvelle exécution garde le résultat précédent à côté.

**Table de correspondance SCF.** Elle est vide au départ. La plateforme peut proposer un rapprochement par libellé ; un comptable l'approuve et le signe. Aucun code n'est présenté comme exact par défaut.

**Cycle mensuel d'un dossier (jours ouvrés après la fin du mois, réglables)**

| Jour | Étape | Qui |
|---|---|---|
| J+1 | Demande des pièces, avec échéances et relances | Système, comptable |
| J+2 | Import du journal, contrôles, préparation tracée | Comptable ou client par lien |
| J+3 | Tests sur toute la population ; couverture du mapping vérifiée d'abord | Système |
| J+3 à J+5 | Chaque exception reçoit une suite : expliquée, correction demandée, remontée | Comptable, client |
| J+5 | Feuille de clôture signée | Comptable, responsable |
| Ensuite | Obligations du mois, en lecture depuis la Fiscalité | Comptable |

**Flux.** Déposer → archiver l'original → valider → mapper → publier l'instantané de travail → tester → qualifier → rapprocher → clôturer → publier le réel approuvé → figer pour l'audit.

**Périmètre minimal :** import CSV et XLSX, archive brute, mapping, tests T1 à T3, tests T4, T5 et T8 sous condition de données, décisions sur exceptions, liste de clôture, export du réel, instantané.

**Automatisations :** validation des lignes, tests déclenchés quand leurs conditions sont réunies, file des écarts, alerte de source périmée, publication seulement après approbation.

**Différé :** liaisons bancaires, tenue comptable complète, consolidation, paie, détection avancée de fraude.

**Tests propres :** empreinte d'origine inchangée ; un réimport ne duplique pas le réel publié ; sous 95 % les tests dépendants sont refusés ; le rapprochement montre les deux côtés.

**KPI :** BK-01 à 08, 10, 11 ; BK-09 en lecture depuis la Fiscalité ; AC-01 à AC-04 PROPOSÉS. **Alertes :** règles `BK` de l'annexe J.

---

# 25. Fiscalité

**Mission.** Organiser règles, applicabilité, échéances, dossiers et preuves de dépôt. La plateforme organise ; elle ne rend pas d'avis juridique autonome. **Lot V4, après revue par un professionnel local.**

**Possède :** ClientTaxProfile, ApplicabilityAssessment, FiscalObligation, ObligationChecklist, TaxCalculationWorkpaper, ReviewRecord, FilingReceipt, PaymentEvidence, ApplicabilityTask. FiscalSource, FiscalRule, RuleVersion, RuleRelease, RuleTestCase et RegulatoryChange vivent dans le registre partagé, sous la responsabilité métier de la Fiscalité.

**Ne possède pas :** les bases comptables, fournies par la Comptabilité.

> Aucun taux, montant ou délai fiscal ne figure dans ce document. La source a recensé 30 règles candidates, presque toutes à partir de sites secondaires. L'annexe M en donne les sujets et le niveau de confiance. Aucune n'est active et aucune ne doit être chargée avant vérification sur le texte officiel.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Praticien fiscal | Rédiger une règle, joindre la source, créer des cas, préparer un dossier | Publier seul sa règle importante |
| Réviseur fiscal nommé | Approuver, renvoyer, publier après source et tests, confirmer l'échéance | Être remplacé par le système |
| Comptable | Fournir les bases, préparer, suivre | Traiter une règle non confirmée comme définitive, déposer sans approbation |
| Associé, responsable | Répartir la charge, prioriser | Approuver un contenu légal sans autorité désignée |
| Contact client (invité) | Déposer les pièces demandées | Voir ou modifier une règle |
| Auditeur, conformité | Lire provenance, approbations et preuves | Modifier règle ou statut |

| Écran | Exigence clé |
|---|---|
| Veille des changements (S-TX-02) | Source et date de capture ; commentaire jamais présenté comme la loi |
| Bibliothèque et fiche de règle (S-TX-04) | Source, juridiction, dates, réviseur, statut, version remplacée |
| Applicabilité (S-TX-03) | Décision, faits à l'appui, date de revue |
| Calendrier (S-TX-05) | Un seul calendrier pour toute la plateforme |
| Liste de préparation (S-TX-06) | Pièces manquantes, propriétaire, dépôt invité |
| Dossier de calcul (S-TX-09) | Formule, entrées, hypothèses, version ; 100 % des tests de non-régression |
| Revue et dépôt (S-TX-06, S-TX-14) | « Déposé » seulement avec reçu |

**De la source au client : neuf étapes.** Détecter sur les sources officielles d'abord → rédiger une note courte → relire et publier, par un réviseur nommé → diffuser le résumé → rapprocher des profils clients → confirmer ou écarter l'applicabilité → envoyer la note du cabinet, sous son nom → ouvrir les tâches de mise à jour → remplacer la règle par une nouvelle version quand elle change.

**Fiche d'une règle.** Identité et version ; attributs de profil qui la rendent applicable ; formule de date et convention pour un jour non ouvré ; montants et formule de pénalité ; période d'effet ; chaîne de sources, texte officiel en tête ; confiance haute, moyenne ou basse ; réviseur et prochaine revue ; tests. La version applicable se choisit à la **date de l'obligation**, pas à la date du jour.

**Trois règles d'honnêteté.** Un report de délai vaut pour une année, avec sa source et sa fin ; il n'est jamais reconduit seul. Une règle non confirmée affiche « à confirmer » partout, y compris dans l'export et l'e-mail, et ne crée ni retard ni pénalité. Si la convention pour un jour non ouvré n'est pas confirmée, l'écran le dit.

**Calculateurs.** Ils arrivent en dernier, seulement pour un périmètre borné, avec formule relue, 100 % des tests réussis et validateur nommé. Un test en échec retire le calculateur.

**Flux.** Obligation : Non commencée → Collecte → Prête pour revue → Revue → Prête à déposer → Déposée avec reçu → Payée → Archivée. Une règle remplacée ne réécrit pas les calculs passés ; elle ouvre une revue des périodes actives.

**Périmètre minimal :** registre des règles avec source et dates, profil du client, obligations contrôlées, liste de pièces, rappels, réviseur désigné, dossier de calcul manuel, reçu.

**Automatisations :** recherche des clients touchés par une règle publiée, rappels d'échéance, demande de pièces, alerte de préparation insuffisante, retrait d'un calculateur en échec de test.

**Différé :** génération de déclarations, dépôt et paiement automatiques, assistant d'interprétation.

**Tests propres :** règle non confirmée = aucune échéance définitive ; publication = réviseur, source, dates et tests ; un échec de test retire le calculateur ; l'historique garde sa version.
**Principal risque.** Une seule personne qui publie toutes les règles est un goulot et un point de rupture. Le réviseur est nommé avant la première vente et le nombre de règles est plafonné.

**KPI :** TX-01 à 09 ; TX-10 à TX-12 PROPOSÉS. **Alertes :** règles `TX` de l'annexe J.

---

# 26. Contrôle de gestion et performance

**Mission.** Transformer les données d'exploitation et de finance en mesures cohérentes, écarts expliqués, prévisions et décisions de ressources. Livré en deux lots : V1B sous condition, V3 complet. En H1, l'aide à la décision du §3.4 montre une marge observée, un budget comparé au dépensé et à l'engagé, et une trésorerie prévue. Elle n'attend pas la condition O-11, car elle ne décompose aucun écart.

**Possède :** KPIDefinitionVersion (dont il est responsable), Standard, Target, BudgetVersion, DynamicPackage, ResourceEnvelope, CostLineMapping, AllocationRule, ForecastVersion, Scenario, VarianceInstance, VarianceComponent, VarianceClassification, ExplanationRequest, Explanation, ManagementReview. Les inducteurs d'activité viennent des Opérations ; les entités source DecisionBrief et ActionOutcome vivent dans le moteur de décision partagé.

**Ne possède pas :** le réel. Il vient de la Comptabilité et des modules d'exploitation.

**Quatre notions à ne pas confondre :** budget d'origine (figé), budget flexible (recalculé à l'activité réelle), prévision (révisable), enveloppe autorisée (droit de dépense actuel). Ce sont quatre enregistrements versionnés.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Contrôleur de gestion | Versionner KPI et standards, publier les écarts, demander et contester une explication | Modifier le réel, affirmer une cause sans preuve |
| Responsable de budget | Expliquer, joindre une preuve, agir dans sa délégation, demander une réaffectation | Modifier le budget d'origine, dépasser son enveloppe |
| Directeur financier, direction | Approuver enveloppes, hypothèses et dossiers importants | Contourner version et traçabilité |
| Responsable opérationnel | Confirmer les faits de son processus, proposer une action | Réécrire le réel ou une formule |
| Contributeur terrain | Signaler un blocage, corriger un fait, confirmer un résultat | Voir des données financières ou RH plus larges |
| Comptable | Publier le réel validé et ses réserves | Porter la cause opérationnelle |

| Écran | Exigence clé |
|---|---|
| Cockpit (S-CT-01) | Nature, source et fraîcheur sur chaque carte |
| Dictionnaire des KPI (S-CT-11) | Formule, propriétaire, version, demande de changement |
| Budget et enveloppes (S-CT-03, S-CT-10) | Quatre notions séparées |
| Pont d'écart (S-CT-02) | Arithmétique visible, résidu affiché |
| Explications (S-CT-05) | Le commentaire ne modifie pas le réel ; un rejet reste visible |
| Prévision et scénarios (S-CT-10, S-CT-12, S-CT-13) | Hypothèse modifiée visible, intervalles |
| Décisions et actions (S-CT-11, partagé) | Options, approbation, résultat |

**Cadence proposée, en jours ouvrés après la clôture :** J+1 réel validé ; J+2 ponts d'écart et demandes d'explication ; J+3 à J+5 explications et revue ; J+5 rapport approuvé ; J+6 revue de marge par contrat, en V3 seulement (ARB-28). C'est un réglage par défaut, à configurer par client. La relance part 3 jours ouvrés avant la clôture.

**Contrôlabilité.** Le contrôleur classe chaque inducteur : agissable, en partie, ou externe. Ce classement est versionné, jamais déduit par le système.

**Clés de répartition.** Ce sont des choix de gestion, pas des faits. Elles sont proposées par une personne, approuvées par une autre, versionnées ; l'ancien résultat est conservé. Au-delà de 40 % de coût réparti, un avertissement s'affiche (HYPOTHÈSE, SD-27). Un client sans accord sur ses clés ne voit que la marge observée. La marge par contrat suppose des factures qui nomment le contrat et des coûts reliés aux missions : à vérifier avant de la promettre.

**Lot V1B, « contrôle de gestion léger » : définition unique.** C'est un **sous-ensemble du présent module**, livré comme un lot séparé, pendant H1, seulement si sa condition est remplie. Tout autre passage du document y renvoie.

| Élément | Définition |
|---|---|
| Condition d'ouverture (O-11) | Trois mois consécutifs de coûts et d'activité importés sans contrôle rouge ouvert, classement des coûts signé par le client, un budget ou un standard approuvé |
| Décision d'ouvrir | Porteur et contrôleur du client, par écrit. Sans elle, H1 est livré sans V1B et reste complet |
| Fonctions comprises | Import du réel et d'un budget ; standards ; pont activité, prix et usage ; demande, remise et contestation d'explication ; séparation observé, estimé et réparti |
| KPI | CT-01 à CT-06, CT-13 |
| Alertes | CT-VAR-01, CT-VAR-02, CT-DRV-01, CT-CLS-01 |
| Rapports | RP-CT-01, RP-CT-02 |
| Exigences | FR-017, FR-018 |
| Terminé quand | Tests M-13, M-14 et S-10 réussis, puis une clôture mensuelle réelle faite de bout en bout avec le client |
| Exclu, réservé à V3 | Prévision, scénarios, enveloppes, clés de répartition, marge par contrat, réaffectation, CT-07 à CT-12, CT-14 à CT-20 |

**Automatisations :** calcul des KPI et des ponts à la publication du réel, demande d'explication au-delà d'un seuil, rappels, escalade d'un écart inexpliqué, dossier de décision si l'enveloppe est dépassée, comparaison du résultat attendu et obtenu.

**Différé :** optimisation des enveloppes, réaffectation entre entités juridiques, scénarios complets, signaux de marché, prévision par IA.

**Tests propres :** le pont se réconcilie au total ou montre un résidu ; une explication ne change pas le réel ; la prévision n'écrase pas le budget ; une réaffectation hors délégation est escaladée.

**KPI :** CT-01 à 15 ; CT-16 à CT-20 PROPOSÉS. **Alertes :** règles `CT` de l'annexe J.

---

# 27. Audit, risques et conformité

**Mission.** Planifier, figer, tester, constater, faire répondre et vérifier de façon indépendante. **Lot V3.**

**Possède :** AuditEngagement, IndependenceDeclaration, Risk, Control, RiskControlLink, AuditProgramme, Procedure, PopulationSnapshot, Sample, TestRun, WorkingPaper, EvidenceRequest, EvidenceItem, Misstatement, Finding, ManagementResponse, RemediationAction, Retest, ReviewPoint, SignOff, MaterialityConfig.

**Ne possède pas :** les enregistrements sources, l'exécution des corrections, le jugement professionnel.

Ce module métier est distinct du journal d'audit **technique** du chapitre 30.

| Rôle | Peut | Ne peut pas |
|---|---|---|
| Responsable d'audit | Approuver périmètre, risques, seuil de signification, programme, rapport | Modifier une source, signer avec un point de revue ouvert |
| Auditeur | Exécuter tests et échantillons, proposer exceptions et constats | Valider sa propre revue, modifier un instantané |
| Audité (invité) | Déposer les preuves demandées, répondre | Voir les papiers de travail, modifier une conclusion |
| Responsable d'action | Proposer et exécuter une correction | Clore le constat |
| Réviseur indépendant | Contester, lever, signer | Revoir une procédure qu'il a préparée |
| Responsable conformité | Tenir le registre des contrôles | Reclasser une conclusion d'auditeur hors processus |

| Écran | Exigence clé |
|---|---|
| Mission et risques (S-AU-02, S-AU-04) | Planification bloquée si un risque important n'a pas de procédure |
| Instantané et population (S-AU-02) | Période, filtres, requête, nombre de lignes, empreinte |
| Tests (S-AU-05, S-AU-06, S-AU-07) | Chaque exception a une décision |
| Demandes de preuve (S-AU-08, S-AU-09) | Invité limité à sa demande |
| Constats (S-AU-10, S-AU-11) | Exception distincte d'un constat ; cause, critère, effet |
| Corrections et nouveau test (S-AU-14, S-AU-20) | Clôture par un réviseur ; risque résiduel accepté par une personne habilitée |

**Les sept étapes et leurs verrous**

| Étape | Ce qui bloque la suivante |
|---|---|
| 1. Acceptation | Lettre de mission jointe, déclaration d'indépendance de chaque membre |
| 2. Planification | Chaque risque important a une procédure ; seuil de signification approuvé |
| 3. Travaux | Instantané figé avec empreinte ; préparateur et relecteur distincts |
| 4. Constats | Condition, critère, cause, effet, recommandation et gravité renseignés |
| 5. Revue | Aucun point ouvert |
| 6. Dossier d'appui au rapport | Signature du responsable ; le rapport est rédigé, émis et signé par l'auditeur |
| 7. Suivi | Action validée par l'approbateur, ou date renégociée par lui |

**Seuils et échantillons.** Le seuil de signification est un jugement saisi par le responsable, avec base et motif. Aucun pourcentage n'est recommandé. L'échantillonnage par unité monétaire suit par défaut : valeur de la population × facteur ÷ anomalie tolérable, avec un facteur de 3,0 pour 95 % de confiance sans erreur attendue. Le tirage est reproductible. L'auditeur approuve les paramètres ; la plateforme ne certifie aucun résultat et ne revendique aucune conformité aux normes.

**Flux.** Mission : Brouillon → Approuvée → Planifiée → Travaux → Revue → Rapport → Suivi → Close. Constat : Brouillon → Revu → Émis → Réponse → Action convenue → Réalisée → Retestée → Clos ou Risque résiduel accepté.

**Périmètre minimal :** mission, risques et contrôles, procédures, instantané, demandes de preuve, tests T1 à T3 si applicables, décisions sur exceptions, registre des constats, réponse, échéance, nouveau test.

**Automatisations :** contrôle de couverture des risques, rappels de preuves, escalade des constats en retard, file de nouveaux tests, rapprochement avec un constat antérieur, signature bloquée si un point reste ouvert.

**Différé :** audit légal complet, moteurs d'échantillonnage avancés, contrôle continu, score de risque par IA.

**Tests propres :** aucun test avant instantané et empreinte ; couverture des risques importants sous 100 % bloque la validation de la planification ; l'invité ne voit aucun papier de travail ; une déclaration du responsable ne clôt jamais un constat.

**À faire vérifier avant toute vente :** conservation des papiers de travail, seuils légaux d'audit, normes algériennes d'audit publiées après 2016, hébergement des données du client (O-28).

**KPI :** AU-01 à 12 ; AU-13 à AU-15 PROPOSÉS. **Alertes :** règles `AU` de l'annexe J.

---

# 28. Signaux externes (extension future)

Capacité H3, nommée SIGHT dans la source : rapprocher un signal extérieur (prix, pénurie, texte publié) de l'exposition réelle d'un client. Elle exige une source libre et licite, un partenaire pilote et une valeur mesurable. Aucune source payante ne peut devenir obligatoire. Ce n'est ni un module de données métier, ni le moteur d'IA de la plateforme.

**Ce qui compte est la carte d'exposition**, pas le fil d'actualité : dépense par catégorie tirée du journal, part exposée au marché saisie par le client, clauses du contrat. Une catégorie sans dépense n'apparaît pas. Un prix administré se suit comme un changement de politique, pas comme un marché.

**Cycle :** capturer → noter la source → publier par un relecteur nommé → rapprocher de l'exposition → évaluer → décider → revoir.

| Note | Source | Usage |
|---|---|---|
| A | Officielle ou primaire | Utilisable |
| B | Secondaire reconnue | Utilisable avec mention |
| C | Unique ou non vérifiée | Visible des relecteurs seulement ; n'alimente jamais un budget |

Tout effet estimé sépare la part **prouvée** de la part **supposée**. Une information de presse n'est pas un coût. Les KPI SG-01 à SG-06 et les règles `SG` sont au catalogue, sans engagement de construction.

---

# PARTIE V — CONFORMITÉ, SÉCURITÉ ET EXPÉRIENCE

# 29. Réglementation algérienne et données personnelles

## 29.1 Algérie First

L'Algérie est la première juridiction de référence. Le pack pays `DZ` doit être modulaire et versionné. Le cadre juridique n'est pas codé en dur dans l'application ; chaque obligation est représentée par une donnée réglementaire et une règle liée à une source.

La plateforme ne prétend pas couvrir toutes les obligations de toutes les entreprises. Chaque domaine réglementaire doit être qualifié, documenté et validé avant activation.

## 29.2 Structure d'une règle réglementaire

Chaque règle conserve :

- référence du texte officiel et autorité émettrice ;
- nature du texte et article/alinéa ;
- URL et copie archivée de la source ;
- langue officielle du document et traduction informative ;
- date de publication, entrée en vigueur et fin d'effet éventuelle ;
- portée territoriale, activité, catégorie d'entité et conditions ;
- statut d'interprétation juridique ;
- règle technique correspondante et tests ;
- auteur, relecteur métier, relecteur juridique et approbateur ;
- version, hash, supersession et historique.

Pour un texte algérien publié au Journal officiel en arabe, le texte arabe officiel constitue la référence juridique qui fait foi. Lorsqu'une version française ou une traduction existe, elle est conservée pour faciliter la lecture, mais clairement identifiée comme traduction et ne remplace pas la source arabe. En cas de divergence ou d'ambiguïté, la plateforme n'arbitre pas : elle affiche les deux versions, marque `REVIEW_REQUIRED` et exige une validation juridique avant toute activation ou modification de règle.

## 29.3 Mise à jour par les organismes publics

La veille documentaire doit surveiller les sources publiques officielles pertinentes : Journal officiel, ministères, autorités sectorielles, organismes de contrôle et wilayas selon l'activité.

La détection d'une publication peut être automatisée ; l'interprétation, l'applicabilité et la publication d'une règle active ne le sont pas. La chaîne de validation du §14.6 s'applique à chaque changement.

## 29.4 Lois 18-07 et 25-11 : données personnelles

Cette section résume une lecture des textes faite le 19 décembre 2026. Elle prépare le travail d'un juriste ; elle ne le remplace pas. La copie de la loi 18-07 consultée [J2] n'est pas consolidée : la loi 25-11 [J1] a modifié certains de ses articles et abrogé les articles 10 et 11.

| Sujet | Texte | Conséquence pour le produit | Point à confirmer |
|---|---|---|---|
| Formalité préalable | Loi 18-07, art. 12 à 14 et 17 : déclaration ou autorisation auprès de l'autorité nationale (ANPDP) | **Aucun traitement réel avant la formalité.** Table `authority_filing` : traitement, type, date, récépissé, pièces | Régime applicable à chaque traitement, dont la géolocalisation |
| Base du traitement | Loi 18-07, art. 7 : consentement exprès par principe, avec des exceptions (obligation légale, contrat, intérêt légitime…) | Base enregistrée par traitement ; pas de consentement imposé partout | Base retenue pour les salariés et conducteurs |
| Profilage | Loi 25-11, art. 3 : la définition couvre le rendement au travail, le comportement, la localisation et les déplacements | Tout KPI ou historique rattaché à un conducteur ou à un technicien est traité comme un profilage potentiel | Analyse par traitement |
| Délégué à la protection des données | Art. 41 bis : désignation par le responsable du traitement ; coordonnées communiquées à l'autorité ; un délégué peut servir plusieurs responsables | Champ obligatoire du tenant avant tout traitement réel ; table `dpo_designation` | Désignation côté NextTransit et côté client |
| Registres | Art. 41 bis 2 : registre du responsable et registre du sous-traitant | Deux registres séparés, exportables | Contenu exact du modèle |
| Carnet automatisé | Art. 41 bis 3 : tenu par le responsable **et** le sous-traitant ; couvre collecte, modification, **consultation**, communication, effacement ; motif, date, heure et, si possible, identité | Les **lectures** de données personnelles sont journalisées, pas seulement les écritures | Niveau de détail attendu |
| Usage du carnet | Art. 41 bis 3 : réservé à la vérification de légalité, au contrôle interne, à l'intégrité et à la sécurité, aux procédures pénales | Table séparée. **Aucune réutilisation** pour des KPI, du support commercial ou de l'analyse | Durée de conservation |
| Étude d'impact | Art. 41 bis 1 renvoie à l'étude de l'art. 45 bis 6, placé dans un titre de portée pénale | Modèle d'étude prévu ; usage décidé par traitement | Obligation ou bonne pratique pour un traitement commercial |
| Sous-traitance | Loi 18-07, art. 39 : contrat écrit | Contrat versionné, signé avant l'import de données réelles | Clauses types |
| Violation de données | Loi 18-07, art. 43 : notification « sans délai » par le fournisseur de services sur réseaux ouverts au public. Loi 25-11, art. 45 bis 8 : cinq jours, dans le titre de portée pénale | Procédure interne alignée sur le plus strict : alerte du client dès connaissance. Aucun délai légal affiché comme certain | Régime applicable à un SaaS |
| Transfert à l'étranger | Loi 18-07, art. 44 et 45 : autorisation | Aucun flux de données personnelles hors d'Algérie sans autorisation enregistrée | Cas des sauvegardes, du courriel et du support |

**Portée du titre V bis.** Les articles 45 bis à 45 bis 14 visent les traitements à des fins de prévention, d'enquête et de procédure pénales. Le délai de cinq jours ne doit donc pas être présenté comme une règle universelle.

**Veille.** Aucun décret d'application ni délibération de l'ANPDP portant précisément sur la géolocalisation des véhicules n'a été trouvé à cette date. Des publications professionnelles signalent des délibérations de l'autorité, notamment sur les délégués et sur la biométrie de présence. Elles sont à obtenir à la source avant toute règle.

Le logiciel facilite registres, journalisation, demandes des personnes, incidents, conservation et preuves. Il ne se substitue ni au responsable du traitement, ni au délégué, ni au juriste, ni à l'autorité.

## 29.5 Responsable du traitement et sous-traitant

Le rôle juridique est défini par traitement et non par une étiquette globale de société :

- le client est généralement responsable de ses finalités et moyens pour les données opérationnelles de ses salariés, clients, fournisseurs ou opérations ;
- NextTransit agit généralement comme sous-traitant pour les opérations réalisées pour le compte du client ;
- NextTransit peut être responsable de traitement pour ses finalités propres (comptes, sécurité de plateforme, support, gestion contractuelle), dans les conditions applicables.

Chaque tenant renseigne finalité, catégorie de données, personnes concernées, base juridique, destinataires, sous-traitants, transferts, conservation et contact responsable. Le contrat de sous-traitance est versionné.

Ne pas imposer le consentement comme base unique pour tous les traitements. Le choix de la base juridique, les informations à fournir et les droits applicables doivent être définis traitement par traitement avec validation juridique.

## 29.6 Transferts et souveraineté

L'hébergement en Algérie constitue une orientation de souveraineté et de confiance, mais le choix du pays du serveur ne suffit pas à analyser un flux de données.

Une matrice doit couvrir : base de données, fichiers, sauvegardes, e-mail, télématique, monitoring, support, outils de développement, modèle IA, statistiques et sous-traitants. Chaque flux porte pays, destinataire, catégorie de données, finalité, durée, sécurité et base/autorisation applicable.

Aucun transfert international de données personnelles n'est activé avant analyse des exigences pertinentes de la loi 18-07, de ses modifications et validation juridique. Le produit doit pouvoir fonctionner sans service cloud ou API payante externe.

## 29.7 Profilage, géolocalisation et personnes

La géolocalisation d'un véhicule peut devenir une donnée personnelle lorsqu'elle permet d'identifier ou de suivre un conducteur ou une personne. Les finalités, accès, information, durée de conservation, restrictions et éventuelles analyses d'impact doivent être définis.

H1 ne développe pas de score comportemental des conducteurs par défaut. Les premières fonctions de télématique servent d'abord aux positions, états techniques et événements opérationnels. Toute analyse de comportement individuel exige une analyse juridique, un usage justifié, une minimisation des données et une gouvernance spécifique.

**Suivi par conducteur (ARB-69).** La consommation par conducteur, puis la conduite après Traccar, sont permises à ces conditions :

- fonction **éteinte** à la livraison ; le client l'active avec son récépissé ANPDP, la date d'information des conducteurs et la durée de conservation ;
- rôles autorisés seulement, et chaque lecture inscrite au carnet ;
- aucune note globale, aucun classement, aucune accusation tirée d'un calcul ;
- « conducteur inconnu » si le véhicule est partagé ;
- démonstration avec des conducteurs fictifs.

**Autres personnes.**

- Le temps passé par un technicien se lit par l'atelier et l'administrateur du client seulement (ARB-67). Rôles : HYPOTHÈSE jusqu'à l'accord du premier client (O-07).
- Un client ou un fournisseur peut être une personne physique. Une nature non précisée est traitée comme une personne. Son nom n'entre ni dans un événement, ni dans une preuve, ni dans le journal d'audit ; la lecture de sa fiche s'inscrit au carnet. Limite connue : la lecture d'une dépense, qui montre le nom du fournisseur, ne s'y inscrit pas encore ; à régler avant toute donnée réelle (O-40).
- Une ligne d'indicateur figée ne porte aucun nom.

## 29.8 Packs sectoriels

Les packs sectoriels (transport, logistique, BTPH, industrie, agriculture, santé ou autres) ne deviennent actifs qu'après vérification des sources officielles, classification des obligations, revue par spécialiste du domaine et tests.

Une règle non vérifiée reste informative et ne peut pas créer de blocage réglementaire automatique.

## 29.9 Conditions avant d'importer des données réelles

Le premier client réel n'est chargé que si ces points sont remplis, preuves à l'appui :

1. rôles juridiques définis par traitement et contrat de sous-traitance signé ;
2. délégués désignés ;
3. formalités ANPDP accomplies, récépissés ou autorisations enregistrés ;
4. registres du responsable et du sous-traitant renseignés ;
5. carnet automatisé actif, lectures comprises, et testé ;
6. personnes informées, notamment les conducteurs si la géolocalisation est activée ;
7. durées de conservation approuvées ;
8. matrice des flux validée, sans transfert non autorisé ;
9. procédure de violation de données essayée au moins une fois.

Jusque-là, seuls des jeux de données fictifs, marqués comme tels, sont utilisés.

---

# 30. Sécurité, isolation et audit technique

## 30.1 Isolation tenant dans PostgreSQL

- `tenant_id NOT NULL` sur chaque table métier tenant ;
- RLS `ENABLE` + `FORCE` ;
- rôle applicatif sans `BYPASSRLS` ;
- politique fermée par défaut ;
- `tenant_id` dérivé du contexte IAM côté serveur, jamais accepté comme vérité depuis le corps de requête ;
- contraintes d'intégrité composites tenant ;
- accès fichier, cache, recherche et export séparés par tenant.

## 30.2 Pattern obligatoire pour les transactions et jobs

Chaque transaction API ou job tenant suit le pattern :

1. valider l'identité, l'appartenance et l'autorisation ;
2. ouvrir une transaction DB ;
3. définir le contexte local à la transaction, avec un paramètre : `SELECT set_config('app.tenant_id', $1, true)`, équivalent sûr de `SET LOCAL` ;
4. exécuter les opérations dans la transaction ;
5. terminer/annuler la transaction ;
6. libérer la connexion au pool sans contexte persistant.

Le worker obtient le tenant depuis un job interne signé/fiable, puis vérifie l'existence et l'état du tenant avant d'ouvrir la transaction. Le payload fournisseur ou webhook ne choisit jamais le tenant.

Chaque job ne traite qu'un contexte tenant à la fois. Le test de réutilisation de connexions poolées doit prouver qu'un job A ne conserve pas son contexte lors du job B.

## 30.3 Identité, rôles et permissions

RBAC complété par la portée organisationnelle : `TENANT`, `ORGANIZATION`, `BUSINESS_UNIT`, `SITE`, `DOMAIN`, `PROCESS`, `ENTITY`.

Permissions granulaires : lecture, création, modification, soumission, approbation, exécution, vérification, export, gestion de configuration, publication de règles. Les permissions d'administration SaaS sont distinctes des permissions tenant.

MFA obligatoire pour les rôles privilégiés. Les mots de passe sont hachés avec un algorithme adapté (Argon2id ou équivalent maintenu). Les sessions ont expiration, révocation et protections CSRF/XSS appropriées.

## 30.4 Accès support temporaire

L'administrateur SaaS ne dispose pas d'accès métier général et permanent. Un accès support est :

- demandé pour un motif précis ;
- autorisé par un rôle habilité du tenant ou par une procédure d'urgence documentée ;
- limité à un périmètre et une durée ;
- visible dans la Control Room et le journal d'audit ;
- révoqué automatiquement ;
- révisable a posteriori.

## 30.5 Secrets, clés et chiffrement

- secrets exclus du dépôt, rotation et séparation des environnements ;
- chiffrement TLS des flux ;
- chiffrement des sauvegardes et fichiers sensibles au repos ;
- gestion de clés documentée, avec rotation et contrôle d'accès ;
- clés de données par tenant à évaluer selon la capacité d'exploitation ;
- aucun secret d'appareil ou jeton Traccar dans le frontend ;
- journaux sans mots de passe, jetons ni données personnelles excessives.

Un gestionnaire de secrets auto-hébergé tel qu'OpenBao peut être évalué dans la whitelist ; aucune édition payante ou fonction commerciale n'est autorisée.

## 30.6 Audit et immuabilité

Les journaux de sécurité, accès, changements de règle, accès support, décisions et traitements personnels ont des finalités distinctes même s'ils partagent une infrastructure technique.

Les tables append-only sont protégées par permissions et triggers SQL. Les chaînes de hash et checkpoints périodiques détectent une altération. SHA-256 prouve l'intégrité du contenu hashé depuis le calcul, mais ne prouve pas à lui seul son origine, sa véracité ou sa recevabilité juridique.

## 30.7 Sécurité applicative

- validation et encodage des entrées ;
- protection CSRF, XSS, SSRF, injections SQL et traversée de répertoires ;
- rate limits par identité, tenant et endpoint ;
- contrôles d'accès côté serveur ;
- segmentation réseau Control Plane / Tenant Plane / Traccar / stockage / observabilité ;
- SAST, SCA, DAST, secrets scanning et SBOM ;
- procédures d'incident cybersécurité et de violation de données séparées ;
- sauvegardes testées et restauration documentée.

## 30.8 Précisions d'implémentation

- **Contexte RLS.** Le tenant est toujours passé en paramètre (§30.2). Il n'est jamais concaténé dans une chaîne SQL.
- **Portée d'organisation.** La RLS garantit l'isolation entre clients. La portée rôle × nœud, à l'intérieur d'un client, est contrôlée par une politique applicative unique, testée sur l'API, les exports, les jobs et les pièces jointes.
- **Cabinets (ARB-24).** L'accès d'un tiers au tenant d'un client passe par un partage daté et révocable. Aucune requête ne lit deux tenants dans la même transaction.
- **Liens invités.** Jeton aléatoire stocké sous forme d'empreinte, une seule demande, expiration, révocation, limite de tentatives, journal d'accès. Le lien ne donne aucune navigation.
- **Fichiers.** Type réel vérifié, taille limitée, analyse antivirus avec un outil libre, nom de stockage non devinable, téléchargement par lien signé de courte durée.
- **Appareils terrain.** Données locales limitées au périmètre de l'utilisateur, effacées à la déconnexion ou à la révocation.

## 30.9 Séparation des tâches minimale

| Action | Ne peut pas être approuvée par |
|---|---|
| Remise en service technique | Le technicien qui a réparé |
| Ajustement de stock au-delà de la tolérance | Le magasinier qui a compté |
| Commande au-delà du seuil | L'acheteur qui l'a proposée |
| Fusion d'identités d'actifs à risque | La personne qui l'a demandée |
| Mapping ou clôture à double contrôle | Le comptable qui l'a préparé |
| Publication d'une règle importante | Son auteur |
| Clôture d'un constat d'audit | Le responsable de l'action |
| Papier de travail | L'auditeur qui l'a préparé |

Dans une petite entreprise où une seule personne cumule les rôles, l'exception est enregistrée avec son motif et reste visible en audit. Elle n'est jamais silencieuse.

---

# 31. Expérience utilisateur, rôles, langues et terrain

## 31.1 Interfaces par fonction

- **Direction** : résultats, risques, décisions, valeur et synthèses.
- **Responsable opérationnel** : Control Room, files, exceptions, affectations et escalades.
- **Responsable métier** : règles tenant, processus, KPI et conformité.
- **Opérateur / technicien** : formulaires courts, tâches, preuves et clôture.
- **Administrateur tenant** : structures, utilisateurs, langue par défaut, packs activés, procédures, configuration.
- **Administrateur SaaS** : tenants, releases, règles globales, réglementation, modèles, observabilité.
- **Auditeur / lecteur** : accès en lecture limité au périmètre autorisé.

## 31.2 Design system

Le design system doit distinguer clairement les données observées, déclarées, calculées, estimées, prédites, hypothétiques et validées. Les statuts, priorités et alertes ne reposent pas uniquement sur la couleur.

**Une carte colorée par section** (demande du porteur du 23/12/2026). Chaque section d'un écran est une carte, avec un bandeau de couleur et une icône. La couleur dit de quoi parle la section, la même sur toutes les pages. Elle ne dit jamais un état : une alerte, un inconnu ou une HYPOTHÈSE garde son mot et son icône.

Thème clair et sombre, densité d'information maîtrisée, navigation cohérente, responsive desktop/tablette/mobile, accessibilité clavier et contrastes WCAG AA.

## 31.3 Langues : français, arabe et anglais

Le produit fonctionne dans trois langues dès H1 : **français (`fr`), arabe (`ar`) et anglais (`en`)** (ARB-16, décision du porteur).

**Quelle langue s'affiche**

| Priorité | Source | Qui la règle |
|---|---|---|
| 1 | Langue personnelle, si l'utilisateur en a choisi une pour cette organisation | L'utilisateur, avec le sélecteur de la barre du haut |
| 2 | Langue par défaut du tenant | L'administrateur du tenant, dans la configuration |
| 3 | Français | Valeur de la plateforme |

- **Le français est la langue par défaut de tout nouveau tenant.** Seul l'administrateur du tenant peut la remplacer par l'arabe ou l'anglais. Le changement est tracé et n'écrase aucune langue personnelle.
- La langue du navigateur ne change rien d'office. Avant la connexion, les pages sont en français, avec un sélecteur visible. Une invitation s'ouvre dans la langue par défaut du tenant.
- Un utilisateur de plusieurs organisations peut avoir une langue différente dans chacune.
- L'administrateur SaaS ne modifie pas la langue d'un client à sa place.

**Ce qui est traduit**

| Élément | Règle |
|---|---|
| Écrans, menus, boutons, messages d'erreur, aide, application de terrain, salle de contrôle | Trois langues complètes. Aucun texte visible n'est écrit en dur dans le code |
| E-mails et notifications | Langue du destinataire, selon le même ordre de priorité |
| Rapports et PDF | Langue du destinataire, à partir d'un seul modèle. Un rapport archivé garde la langue de son émission |
| Exports CSV et XLSX | En-têtes dans la langue de l'utilisateur ; codes techniques identiques dans les trois langues, pour permettre la réimportation |
| KPI, alertes, états, rôles, libellés des packs | Trois libellés pour un seul code stable. Les règles, les calculs et l'audit utilisent le code, jamais le libellé |
| Libellés créés par le client | Saisis au moins dans la langue par défaut du tenant. Sans traduction, le libellé d'origine s'affiche |
| Commentaires, constats, noms, pièces jointes | Jamais traduits automatiquement. Ils restent dans la langue de saisie |
| Textes légaux | Le texte arabe officiel fait foi (chapitre 29). Une version française ou anglaise est marquée « traduction » |

**Arabe, de droite à gauche.** Menus, tableaux, étapes et graphiques sont inversés, pas seulement traduits. Une immatriculation, un code ou un nom latin reste lisible dans l'ordre. Les chiffres occidentaux s'affichent par défaut. Un terme technique garde son équivalent français ou anglais à côté du terme arabe quand l'usage algérien le demande. Les polices sont servies localement.

**Changer de langue ne change que l'affichage.** Les valeurs, unités, devises, dates enregistrées, droits et calculs restent identiques.

**Traduction manquante.** La chaîne d'intégration refuse une version où une clé manque dans l'une des trois langues. Si un cas échappe au contrôle, le texte français s'affiche et l'incident est journalisé ; une clé technique n'apparaît jamais à l'écran.

**Contrôle avant livraison.** Chaque parcours est testé dans les trois langues : formulaires, tableaux, filtres, cartes, unités, graphiques, PDF, e-mails, application de terrain et salle de contrôle. Les termes métier arabes et anglais sont relus par une personne du métier (O-35).

## 31.4 Transparence

Chaque écran affiche la fraîcheur et la provenance lorsque cela influence une décision. Les hypothèses, estimations et résultats mesurés sont visuellement distincts. Les données absentes restent explicitement absentes.

## 31.5 Rôles de référence

| Rôle | Mission principale | Accueil | Accès de base |
|---|---|---|---|
| Direction générale | Résultats, exceptions importantes, scénarios | Web, décisions en attente | Agrégats et décisions ; pas de données RH individuelles par défaut |
| Direction financière | Coûts, enveloppes, approbations | Web | Périmètre financier ; ne modifie pas les sources |
| Responsable de parc | Disponibilité, priorités, fiabilité | Web | Actifs et maintenance de sa portée |
| Chef d'atelier | Planning, qualité, capacité, blocages | Web, tablette | Maintenance et disponibilité des pièces |
| Responsable des opérations | Service, ressources, retards | Web | Missions, ressources, KPI d'exploitation |
| Conducteur, opérateur | Tâches, contrôles, signalements | Mobile hors ligne | Son actif et ses tâches |
| Technicien | Travaux, temps, constats | Mobile, tablette | Ordres de travail affectés |
| Magasinier | Réception, réservation, sortie, comptage | Web, tablette | Ses emplacements |
| Acheteur | Devis, commandes, délais | Web | Fournisseurs et commandes de sa portée |
| Contrôleur de gestion | KPI, écarts, prévisions | Web | Réel validé, standards, budgets |
| Comptable | Import, tests, rapprochement, clôture | Web | Ses dossiers |
| Réviseur fiscal | Règles, applicabilité, calculs | Web | Règles et obligations de sa portée |
| Auditeur, réviseur indépendant | Tests, preuves, constats | Web | Instantanés en lecture et ses travaux |
| Invité | Déposer, confirmer, répondre | Lien expirant | Une seule demande |

S'y ajoutent l'administrateur du tenant et l'administrateur SaaS (§31.1), puis, avec les modules concernés, le responsable comptable, l'associé de cabinet, le responsable conformité et le sponsor des décisions. Chaque rôle ajouté est relié à un jeu de droits avant d'être construit. Les rôles du client pilote sont confirmés au Gate 0 (O-07). H1 ouvre les rôles des modules Actifs et Maintenance, la direction, la direction financière, le contrôle de gestion, l'auditeur en lecture et les administrateurs, puis les rôles de chaque domaine du §3.4 avec son écran.

## 31.6 Menu et marque

- Menu principal : **Accueil, Parc, Préventif, Ordres de travail, Pilotage**. Les entrées Stocks, Missions, Finance, Fiscalité et Audit n'apparaissent que si le module est activé pour le client et autorisé pour le rôle.
- Le menu s'étend avec les domaines de H1 : disponibilité, jours d'arrêt, dépenses, contrats et chantiers, indicateurs, dossiers de décision, import. Le regroupement final est fixé avec l'accueil par rôle (PROPOSÉ).
- La salle de contrôle est l'accueil du responsable opérationnel. Pilotage regroupe KPI, coûts, dossiers de décision et résultats.
- « Parc » désigne tous les actifs, véhicules ou non. Le vocabulaire du pack sectoriel peut le remplacer (engins, machines, équipements).
- Marque : nom « NextTransit » (ARB-01), logo à redessiner ; direction « Cadran », pétrole et ambre, police IBM Plex Sans servie localement. La police arabe est IBM Plex Sans Arabic, servie localement (licence SIL OFL 1.1).
- L'ambre de marque ne sert pas seul à signaler une alerte : un statut a toujours un libellé et une icône.

## 31.7 Premier usage

Un nouveau client voit un parcours guidé, pas un tableau de bord vide ou rempli d'exemples : créer l'organisation, importer ou saisir les actifs, enregistrer les compteurs, créer un premier plan, signaler une anomalie. Un KPI sans données affiche ce qui manque et le lien pour l'ajouter. Un jeu de démonstration vit dans un tenant séparé et marqué comme tel.

| Semaine | Objectif du premier mois (cible, pas garantie) |
|---|---|
| 1 | Registre des actifs chargé, code QR par actif, plans choisis, accès terrain ouverts |
| 2 | Premiers relevés, première liste d'échéances, fraîcheur visible |
| 3 | Premières anomalies et premiers ordres clos avec preuve, première feuille hebdomadaire d'atelier |
| 4 | Premier rapport mensuel, revue des retards avec le client |

## 31.8 Grammaire commune des écrans

Un seul cadre pour tous les modules : sélecteur d'organisation, recherche limitée aux droits, langue, cloche d'alertes, navigation selon le rôle, et **barre de portée** (périmètre, période, base de comparaison, fraîcheur). Chaque nombre de la page suit cette barre. La base de comparaison est un choix affiché, jamais sous-entendu.

| Modèle de page | Structure |
|---|---|
| Accueil | « En attente de vous », cartes d'indicateurs, éléments à surveiller, alertes ouvertes |
| Liste | Filtres, tableau trié par priorité, actions groupées, export |
| Fiche | En-tête avec état, onglets, échéances et chronologie |
| Tableau par états | Cartes avec propriétaire et délai, liste de clôture |
| Dossier | Étapes, options côte à côte, ligne d'approbation |
| Pont et descente | D'un nombre à un autre, par cause, jusqu'aux lignes |
| Rapport | Aperçu, approbation, diffusion, planification |

- **Tiroir de preuve** sur chaque alerte, recommandation ou indicateur, avec quatre onglets : Pourquoi, Données, Règle, Historique.
- **Sobriété.** Huit cartes au plus sur un accueil, huit lignes avant « tout voir », une action principale par page.
- **L'accueil répond à une seule question** par rôle, en dix secondes. Exemples : « que faut-il décider aujourd'hui ? » pour le responsable de parc, « qu'est-ce qui doit sortir de l'atelier ? » pour le chef d'atelier, « mon véhicule est-il apte et que dois-je signaler ? » pour le conducteur.
- **Fonction verrouillée** visible à sa place, avec ce qu'elle exige, données comprises. Pas de fenêtre surgissante. Une seule suggestion par utilisateur et par semaine, et seulement après un geste qui la justifie.
- **Formats.** Jour-mois-année, montants en DZD avec espace fine et devise affichée, chiffres occidentaux par défaut. En arabe, tout l'écran est inversé, et une immatriculation latine reste lisible dans l'ordre.
- **Gravité** toujours donnée par une icône et un mot. Les rapports s'impriment en A4, lisibles en noir et blanc.

## 31.9 Types de sièges et collaboration

| Siège (droit commercial) | Qui | Ce qu'il ouvre |
|---|---|---|
| Bureau | Direction, responsables, contrôleur, comptable, auditeur, administrateur | Accueil complet de son rôle |
| Commentaire | Responsables de budget ou de dépôt | Ses lignes, ses explications, ses actions ; aucune modification de donnée |
| Terrain | Conducteur, technicien, magasinier | Saisie mobile hors ligne, sans analyse. Gratuit dans la source, pour favoriser la saisie |
| Invité | Audité, client d'un cabinet, garage, destinataire | Une demande, par lien expirant |

Le siège ne donne aucun droit de sécurité (ARB-32). Les commentaires sont rattachés à un objet et typés : question, fait, hypothèse, désaccord, décision. Un fait et une hypothèse ne s'affichent pas de la même façon.

---

# PARTIE VI — RÉALISATION ET EXPLOITATION

# 32. Architecture technique

## 32.1 Stack de référence proposée

| Couche | Choix de référence | Condition |
|---|---|---|
| Monorepo | pnpm + Turborepo | Scripts et versions verrouillés |
| Runtime | Node.js 26 LTS | Compatibilité Next/Nest/CI validée avant pin |
| Frontend | Next.js + TypeScript strict | Versions stables approuvées Gate 0 |
| Backend | NestJS + TypeScript strict | API versionnée, validation DTO et permissions serveur |
| Domain packages | TypeScript pur | Fonctions déterministes, tests unitaires, aucune dépendance réseau |
| Base métier | PostgreSQL 19.x + PostGIS 3.7.x | Version mineure et extensions épinglées après test |
| Jobs/cache | Valkey + BullMQ | Déploiement auto-hébergé ; tests de compatibilité et reprise |
| Télématique | Traccar self-hosted | Version épinglée, DB propre, réseau isolé |
| Objet/fichiers | SeaweedFS S3-compatible, édition open source | Seulement les fonctions Apache-2.0 approuvées ; pas d'édition Enterprise payante |
| Carte et distances | MapLibre GL JS et Valhalla, données OpenStreetMap auto-hébergées (§32.9) | Pas de tuiles, géocodage ou routage payant |
| Observabilité | OpenTelemetry + Prometheus + Grafana OSS auto-hébergé | Pas de Cloud/Enterprise payant |
| Tests | Vitest, fast-check, Playwright, Testcontainers, k6 | Exécution locale/CI auto-hébergée |
| Sécurité | gitleaks, Trivy, OWASP ZAP, CycloneDX, cosign | Licences et versions inscrites à la whitelist |
| SMTP | MTA auto-hébergé (par exemple Postfix) | Aucun service d'envoi payant ; délivrabilité à exploiter |

Le choix de Node.js 26 repose sur son statut Active LTS au 19 décembre 2026. PostgreSQL 19 est la version majeure courante depuis le 19 novembre 2026. Le candidat de référence est PostgreSQL 19.x avec PostGIS 3.7.x, qui annonce la compatibilité PostgreSQL 14 à 19. Comme PostgreSQL 19 est récent au moment de cette édition, Gate 0 doit obligatoirement qualifier le couple PostgreSQL/PostGIS, le pilote Node.js, les migrations, les extensions et la compatibilité de la version Traccar retenue. Si un composant obligatoire échoue aux tests, l’ADR peut retenir PostgreSQL 18.x + PostGIS 3.7.x comme base de repli documentée ; ce repli exige les mêmes tests et une décision explicite.

Valkey est retenu comme backend mémoire/queue open source BSD-3-Clause ; BullMQ documente la compatibilité avec Valkey. Le backend BullMQ doit être testé sur la version épinglée. La base PostgreSQL reste la source de vérité durable des données métier.

## 32.2 Dépendances exclues

- Camunda/Flowable ou tout moteur dont la production exige une licence commerciale ;
- BullMQ Pro ou tableau de bord payant ;
- services LLM externes payants ;
- API Google Maps, Mapbox ou géocodage facturé ;
- SMTP/SMS commerciaux obligatoires ;
- stockage objet Enterprise payant ;
- cloud managé obligatoire ;
- édition commerciale requise pour les sauvegardes, l'observabilité ou la sécurité.

Le moteur de règles et le moteur de workflows sont développés en interne en TypeScript. Les standards BPMN/DMN peuvent inspirer la modélisation, mais aucun moteur commercial externe n'est requis.

## 32.3 IA locale

Les modèles IA sont optionnels et exécutés localement. Chaque modèle, poids et tokenizer font l'objet d'une revue de licence avant un usage commercial. L'absence de GPU ou de modèle approprié ne doit pas bloquer les fonctions décisionnelles déterministes.

## 32.4 Stockage et cartes

Le stockage objet est abstrait derrière une interface S3 compatible. SeaweedFS est une option open source avec licence Apache 2.0 pour les fonctions de base ; les fonctionnalités Enterprise payantes sont exclues. Si une fonction critique exige l'édition commerciale, choisir une autre solution open source ou développer l'adaptateur requis.

Les fonds cartographiques doivent être auto-hébergés ou fournis par des données libres utilisables selon leur licence. Les données OpenStreetMap nécessitent le respect de l'ODbL et des obligations d'attribution. Aucun service de tuiles commercial n'est requis.

## 32.5 Organisation du monorepo

```text
/apps
  /web                 # portail tenant et SaaS Control Plane
  /api                 # API NestJS
  /workers             # workers BullMQ, jobs et réconciliation
/packages
  /contracts           # DTO, schémas API et événements versionnés
  /domain              # types métier et invariants
  /semantic-core       # entités, relations et taxonomies
  /rule-engine         # évaluateur déterministe interne
  /calculation-engine  # calculs et formules versionnés
  /decision-engine     # orchestration et contrats de décision
  /workflow-engine     # états, transitions, timers et SoD
  /twin                 # projections et états numériques
  /model-runtime        # exécution contrôlée des modèles
  /connectors           # contrats et adaptateurs d'intégration
  /ui                   # composants et design system
/packs
  /country/dz
  /sector/<sector-code>
  /tenant-templates
/database
  /migrations
  /seeds-reference
  /tests
/infra
  /compose
  /traccar
  /observability
  /backup
/docs
  /adr
  /security
  /operations
  /legal
  /runbooks
```

Les noms peuvent évoluer au Gate 0 ; les responsabilités et frontières doivent être conservées.

## 32.6 Dépendances et licences

Chaque dépendance est identifiée dans un SBOM et un registre approuvé avec licence, version, dépôt source, mainteneur, vulnérabilités connues, usage prévu, obligations de redistribution et justification. Les licences permissives ne dispensent pas de respecter les notices ; les licences copyleft sont analysées selon le mode d'utilisation et de distribution.

Toute fonction réservée à une offre payante est exclue. Un projet open source qui commercialise aussi une édition Enterprise peut être utilisé uniquement si les fonctions requises sont disponibles dans l'édition libre sous une licence compatible.

## 32.7 Emplacement des modules métier

L'organisation ci-dessus ne prévoit pas de place pour les modules métier. Ils vont dans `/modules`, un dossier par module :

```text
/modules
  /assets                # Actifs (H1)
  /maintenance           # Maintenance (H1)
  /commercial            # Clients, fournisseurs, contrats et chantiers (H1)
  /operations  /inventory  /management-control   # aide à la décision en H1 (§3.4), versions complètes ensuite
  /accounting  /audit  /tax   # H2, créés à l'ouverture du lot
```

Des modules communs s'y ajoutent : `/identity`, `/organization`, `/ingestion`, `/decision`, `/kpi`, puis `/reports` et `/sync`.

Chaque module contient son domaine, ses cas d'usage, sa persistance, ses migrations et ses tests. Il n'expose que ses contrats, publiés dans `/packages/contracts`. Un contrôle automatique en CI refuse l'import du code interne d'un autre module et la lecture directe de ses tables.

## 32.8 Versions vérifiées le 19 décembre 2026

| Composant | Constat | Conséquence |
|---|---|---|
| Node.js | 26 est la version LTS active depuis le 28/10/2026 ; 24 est en maintenance ; 22 arrive en fin de vie le 30/04/2027 | Node 26. L'ancien dépôt utilise Node 22 : ne pas reprendre ce choix |
| PostgreSQL | 19.0 publié le 19/11/2026 ; 18.7 disponible | 19.x si la qualification réussit, sinon 18.x |
| PostGIS | 3.7.0 publié le 30/10/2026, compatible PostgreSQL 14 à 19 | 3.7.x |
| Traccar | 6.18.1 publié le 03/12/2026 | Candidat à épingler après essais |
| TimescaleDB | Cœur sous Apache 2.0. Compression en colonnes, agrégats continus, politiques de rétention et tâches planifiées sous licence Timescale (TSL). Prise en charge de PostgreSQL 19 non trouvée | Non retenu pour H1 ; réexamen documenté dès H2 si le test de charge l'exige (ARB-25) |

PostgreSQL 19 a un mois à la date de ce document. La qualification du Gate 0 n'est pas une formalité : au moindre composant incompatible, la base de repli 18.x s'applique.

L'outil de migration de schéma n'est fixé par aucune des sources. L'ADR-016 retient `dbmate` : du SQL simple, seulement vers l'avant, avec une empreinte qui verrouille chaque migration publiée. L'essai de la pile a réussi le 20/12/2026 avec PostgreSQL 19 ; TypeScript reste en 6.0 tant que NestJS n'accepte pas la version 7 (ADR-025).

## 32.9 Cartes et distances

- **Valhalla calcule, MapLibre affiche** (ARB-73). Les deux tournent sur notre serveur, avec les données OpenStreetMap de l'Algérie. Aucune position ne part chez un tiers.
- **L'essai passe avant le code** : mémoire, disque et temps mesurés ; vingt trajets connus comparés, pistes et chantiers compris ; carte lisible en arabe. S'il échoue, les distances restent saisies.
- **La source reste visible** : distance saisie, calculée ou mesurée. Une distance calculée ne remplace jamais un compteur. La version du moteur et la date de la carte sont gardées avec elle.
- Un lieu sans position, ou loin de toute route connue, donne « non calculable », jamais zéro.
- **Aucun itinéraire « autorisé aux poids lourds »** : les limites de poids et de hauteur manquent presque partout en Algérie dans ces données.
- Un écart avec le compteur est à expliquer ; il n'accuse personne.
- Valhalla n'est pas ouvert sur Internet, ne reçoit aucun nom et ne garde aucune position. S'il s'arrête, les missions continuent.
- La mention « © OpenStreetMap », avec son lien, figure sur chaque carte et dans chaque rapport qui en montre une.

---

# 33. Stratégie de tests et définition de terminé

## 33.1 Pyramide de tests

- tests unitaires nombreux pour domaine, calculs et moteurs ;
- tests property-based sur dates, unités, montants et invariants ;
- tests d'intégration PostgreSQL, Valkey, stockage et API ;
- tests de contrats API et événements ;
- tests end-to-end navigateur limités aux parcours critiques ;
- tests de charge, résilience, sécurité et restauration.

Aucun test ne dépend d'un service payant. Les tests utilisent des conteneurs et jeux de données versionnés.

## 33.2 Golden datasets des règles

Chaque règle active possède au minimum cinq cas versionnés :

1. `PASS` ;
2. `FAIL` ;
3. `REVIEW_REQUIRED` ;
4. `INSUFFICIENT_DATA` ou `STALE` ;
5. cas limite (exactement au seuil, unité convertie ou frontière de date d'effet).

Chaque jeu inclut entrée normalisée, pack/version, règle/version, résultat attendu et justification. La CI échoue si une règle active ne possède pas ses cas minimaux.

## 33.3 Tests temporels et time-travel

- dates avant, pendant et après `effective_from` / `effective_to` ;
- décision historique rejouée avec la version applicable à sa date ;
- workflow V1 poursuivi sur V1 après publication de V2 ;
- activation datée d'un pack sans recalcul silencieux du passé ;
- changement de formule sans altération des anciens calculs ;
- test de non-régression réglementaire sur au moins 100 décisions historiques représentatives avant publication d'une nouvelle version majeure de pack.

## 33.4 RLS — matrice de tests bloquante

Une matrice d'au moins 50 scénarios est exécutée en CI à chaque merge :

- lecture croisée sur les tables critiques ;
- écriture, modification et suppression croisée ;
- export CSV/JSON et accès aux fichiers ;
- recherche, index, cache et clés ;
- jobs asynchrones A vers B ;
- réutilisation de connexion poolée entre tenants ;
- mapping Traccar et device inconnu ;
- tentative de falsification de `tenant_id` ;
- tentative d'accès via rôle privilégié non autorisé ;
- accès support expiré ou révoqué.

Un seul échec bloque le merge.

## 33.5 Idempotence et désordre

Tests obligatoires :

- même webhook deux fois : une seule position canonique ;
- même fichier importé deux fois : aucun doublon ;
- même contenu avec nouvelle clé : détection métier, pas création silencieuse ;
- positions reçues t2 avant t1 : état courant à t2, historique conservé ;
- device inconnu : quarantaine sans association tenant ;
- payload avec tenant falsifié : tenant déterminé par le mapping serveur ;
- job rejoué après crash : aucun double coût, dossier ou approbation ;
- retry épuisé : dead-letter et alerte opérationnelle.

## 33.6 Tests de calcul

`fast-check` ou outil équivalent vérifie les propriétés des calculs : conservation des unités, monotonie lorsque prévue, absence de division par zéro, comportement des bornes, invariants financiers et reproductibilité.

Les résultats sont comparés à des jeux de référence calculés indépendamment du code.

## 33.7 Tests API et événements

Chaque endpoint possède un contrat OpenAPI. Chaque événement a un schéma versionné et un test de compatibilité. Les modifications cassantes doivent être versionnées et les consommateurs testés avant déploiement.

## 33.8 Tests de preuves

- modification d'un octet détectée par hash ;
- chaîne de hash vérifiable ;
- tentative UPDATE/DELETE refusée sur tables append-only ;
- correction produit un nouvel événement ;
- ancienne preuve demeure identique après correction source ;
- rapport de décision reconstructible avec versions historiques.

## 33.9 Tests modèles et IA

Pour M1–M6 : tests dimensionnels, données manquantes, horodatages, bruit, valeurs extrêmes, dérive, métriques de faux positifs et faux négatifs, mode shadow et rollback.

Les modèles physiques sont validés sur données terrain représentatives et autorisées. Les tests synthétiques valident le code uniquement.

Pour H3 : tests d'accès tenant, fuite d'information, prompt injection, citations de preuve, limites d'action, exactitude, refus, biais et audit des sorties.

## 33.10 Sécurité et chaîne logicielle

- gitleaks ou équivalent pour secrets ;
- Trivy ou équivalent pour images et dépendances ;
- SAST/DAST libre ;
- SBOM CycloneDX ;
- signature d'images avec cosign ;
- analyse des licences ;
- test RLS complet avant la sortie des Gates 1, 4 et 7, en plus de son exécution à chaque merge ;
- modèle de menace mis à jour aux changements structurants.

## 33.11 Restauration et PRA

La restauration complète est testée au moins trimestriellement dans un environnement isolé, avec contrôle des row counts, échantillons d'empreintes, documents et RLS.

Objectifs initiaux proposés, à valider selon l'infrastructure :

- RPO transactionnel : 15 minutes ;
- RPO analytique/télématique : 1 heure ;
- RTO service prioritaire : 4 heures.

Une sauvegarde non restaurée en test n'est pas considérée comme une sauvegarde garantie.

**Aucune donnée réelle n'entre avant une restauration réussie** (porteur, 23/12/2026) : une répétition avec des clients fictifs, puis un essai chronométré sur le serveur choisi, avant le premier client. Chaque compte rendu donne la durée et les données perdues.

## 33.12 Définition de terminé

Une fonctionnalité est terminée lorsque :

- le test d'acceptation est écrit et passe ;
- les tests de sécurité/tenant pertinents passent ;
- les preuves d'exécution sont archivées ;
- la documentation API et exploitation est mise à jour ;
- les métriques et alertes sont présentes si la fonction est opérée ;
- le responsable métier, technique ou juridique concerné approuve lorsque nécessaire.

Une capture d'écran ou un statut renseigné manuellement ne prouve pas le fonctionnement.

## 33.13 Compléments pour les modules métier

- **Tests communs** : les huit tests du §19.4 pour chaque module livré.
- **Tests propres** : ceux des chapitres 20 à 27, repris à l'annexe E.
- **KPI** : chaque KPI livré possède un jeu de référence calculé à la main, avec exclusions et cas sans dénominateur.
- **Portée rôle × nœud** : accès refusé par URL, API, export, job et pièce jointe.
- **Hors ligne** : double envoi, désordre, conflit, coupure pendant l'envoi d'une photo.
- **Parcours client** : chaque lot est essayé dans un navigateur comme un nouveau client, de l'inscription au pilotage, sans donnée préchargée.
- **Langue** : chaque parcours livré est testé en français, en arabe de droite à gauche et en anglais (§31.3).

Une story est terminée quand elle satisfait le §33.12 et que la boucle d'apprentissage prévue pour son domaine enregistre bien son résultat.

## 33.14 Développement par des agents : garanties exigées

Le produit est écrit par des agents de développement, relu par un autre agent et accepté par des personnes. Le détail est dans `docs/agents.md` ; les définitions sont dans `.claude/agents/`. Ces garanties ne se réduisent jamais :

1. **Une mission, une branche, un agent qui écrit, une demande de fusion.** La fiche de mission dit le but, les fichiers, les décisions prises et ce qui reste ouvert.
2. **L'agent qui contrôle n'est pas celui qui a écrit.** Il reçoit la livraison sans l'avis de l'auteur et cherche à la casser.
3. **Un essai par règle de sécurité ou de calcul**, vu en échec quand on retire la règle.
4. **Un chiffre s'essaie contre une autre source** : jeu calculé à la main, écran d'origine, somme de ses lignes.
5. **Le parcours est essayé dans un navigateur**, dans les trois langues et à la largeur d'un téléphone, avec les données de démonstration.
6. **Rien n'est fusionné, déployé ou supprimé sans l'accord écrit du porteur.** Un contrôle vert ne le remplace pas.
7. **Une règle métier floue remonte à Akram**, une question technique ou de sécurité à Redha. La question est d'abord posée. Sans réponse, un choix que l'on peut défaire est retenu, écrit et marqué « à confirmer ». Attendent toujours une réponse : une étape qui ne se défait pas, une nouvelle règle d'alerte d'un domaine (§3.4), un seuil métier et un nouvel usage de données personnelles.
8. **Un compte rendu dit ce qui n'a pas été vérifié.**
9. **Une leçon tirée d'un défaut entre dans les consignes** des agents, pour que le défaut ne revienne pas.

---

# 34. Capacité, performance et objectifs de service

## 34.1 Principe

Les capacités ci-dessous sont des hypothèses de planification et de tests, pas des limites commerciales ni des garanties. Les résultats réels dépendent du matériel, des protocoles, de la fréquence d'émission, des index, de la rétention, du réseau et de la concurrence.

Le dimensionnement doit être mesuré sur l'infrastructure cible avant toute promesse contractuelle.

## 34.2 Trois paliers de charge

| Palier | Tenants | Entités actives par tenant | Appareils télématiques totaux | Hypothèse fréquence position | Débit moyen théorique |
|---|---:|---:|---:|---:|---:|
| Pilote | 1–3 | jusqu'à 2 000 | jusqu'à 100 | 1 position / 30 s | environ 3,3 msg/s |
| Croissance | jusqu'à 10 | jusqu'à 10 000 | jusqu'à 1 000 | 1 position / 15 s | environ 67 msg/s |
| Extension | jusqu'à 100 | jusqu'à 50 000 | jusqu'à 10 000 | 1 position / 10 s | environ 1 000 msg/s |

La formule de premier ordre est : `débit moyen = nombre d'appareils / intervalle d'émission en secondes`. Le dimensionnement doit ajouter les rafales de rattrapage après perte réseau, les messages CAN plus fréquents et les autres événements.

## 34.3 SLO indicatifs de départ

| Fonction | Objectif de test initial |
|---|---|
| API lecture métier | p95 < 400 ms sous charge de référence |
| API écriture métier | p95 < 700 ms hors traitement asynchrone long |
| Liste Control Room courante | p95 < 500 ms sur dataset de référence |
| Évaluation d'une règle déterministe simple | p95 < 200 ms, hors ingestion et calculs lourds |
| Accusé webhook Traccar | Après persistance durable inbox, p95 < 1 s |
| Projection twin après position reçue | p95 < 30 s pour flux normal connecté |
| Retard de réconciliation | fenêtre maximale définie par runbook et testée |
| Disponibilité pilote | cible interne indicative 99,5 % mensuelle après instrumentation |

Ces valeurs sont des objectifs techniques de qualification. Elles ne constituent pas un SLA client avant validation de l'exploitation et des moyens d'astreinte.

## 34.4 Mesure et capacity planning

Chaque palier doit avoir : données de charge, profil matériel, version logicielle, nombre de connexions, CPU, RAM, latence p50/p95/p99, taille DB, stockage brut et compressé, retard jobs, taux d'erreur et comportement de rattrapage.

Le passage de palier exige un benchmark reproductible, pas une extrapolation à partir d'un seul test local.

---

# 35. Exploitation du SaaS et reprise d'activité

## 35.1 Observabilité

Le produit doit intégrer logs structurés, métriques, traces distribuées et identifiants de corrélation. Les outils sont auto-hébergés et approuvés par licence.

Alertes de base :

- échec API ou taux d'erreur anormal ;
- backlog de jobs et dead letters ;
- évaluations nocturnes en retard ;
- retard ou échec de synchronisation Traccar ;
- croissance disque et base ;
- sauvegarde échouée ;
- échec du test périodique de restauration ;
- certificat ou secret en fin de validité ;
- violation ou alerte RLS ;
- changement de règle ou pack non validé ;
- erreurs répétées de connecteur.

Les logs ne contiennent pas les secrets ni des données personnelles inutiles. Le `tenant_id` est présent lorsque nécessaire pour le diagnostic, mais l'accès à ces logs reste contrôlé.

## 35.2 Modèle de support

- L1 : réception, qualification, informations utilisateur et triage ;
- L2 : analyse fonctionnelle, configuration, connecteurs et opérations tenant ;
- L3 : développement, base, sécurité, architecture et incidents complexes.

Le support doit disposer de runbooks pour incident DB, backlog, perte Traccar, restore, certificat, fuite tenant suspectée, règle erronée, pack pays erroné et indisponibilité de Control Room.

## 35.3 Gestion des incidents

Niveaux internes :

- `SEV1` : indisponibilité majeure, fuite inter-tenant, corruption, compromission ou perte de données ;
- `SEV2` : dégradation importante d'un service métier ou intégration ;
- `SEV3` : incident limité, défaut de présentation ou anomalie contournable.

Chaque incident possède commandant d'incident, chronologie, impact, tenants concernés, mesures de confinement, communication, cause racine, action corrective et revue post-incident.

Les incidents de sécurité informatique et les violations de données personnelles sont liés mais traités avec des qualifications et procédures distinctes.

## 35.4 Sauvegarde

- sauvegardes PostgreSQL cohérentes ;
- archivage WAL si nécessaire pour atteindre le RPO retenu ;
- sauvegarde des fichiers et objets ;
- copies chiffrées séparées du serveur de production ;
- restauration trimestrielle chronométrée ;
- rotation et durée de conservation documentées ;
- vérification d'intégrité et contrôle RLS après restauration ;
- accès aux sauvegardes limité et journalisé.

## 35.5 Exploitation Traccar

La mise à jour Traccar suit un cycle propre : lecture du changelog, contrôle des CVE, sauvegarde, test de compatibilité protocoles, test de forwarding/reconciliation, déploiement limité, observation puis généralisation. Les versions non testées ne sont pas déployées automatiquement.

## 35.6 Fonctions de compte et de messagerie

Les sources ne décrivent pas ces fonctions, pourtant indispensables dès le premier client : vérification d'adresse, réinitialisation de mot de passe, invitation, perte du second facteur, départ d'un employé, changement d'administrateur. Elles appartiennent au Gate 1.

Un serveur de messagerie auto-hébergé demande une exploitation réelle : réputation de l'adresse IP, SPF, DKIM, DMARC, suivi des rejets. Si un message critique n'est pas délivré, l'administrateur du client doit disposer d'une voie de secours contrôlée et journalisée (O-16).

---

# 36. Entrée, sortie et migration d'un client

## 36.1 Onboarding tenant

Le parcours standard doit permettre à un tenant de passer de la création à l'exploitation contrôlée :

1. création tenant et acceptation des conditions ;
2. saisie de l'identité juridique et des contacts ;
3. création d'organisation, unités, sites et domaines, et choix de la langue par défaut, préréglée sur le français ;
4. sélection du pack pays Algérie et des packs sectoriels réellement pertinents ;
5. activation des rôles, scopes et délégations ;
6. paramétrage des workflows et règles internes ;
7. déclaration des traitements et politiques de rétention selon le rôle du tenant ;
8. import des entités et historiques avec rapport d'erreurs ;
9. choix du mode sans télématique ou activation du connecteur Traccar ;
10. validation des données, unités et sources ;
11. vérification des règles en mode observation si nécessaire ;
12. formation des rôles ;
13. approbation du tenant pour le démarrage opérationnel.

Le système doit guider le tenant sans présenter un pack sectoriel non validé comme obligation légale.

## 36.2 Migration de données depuis une ancienne version

La migration d'un tenant existant est un chantier de données optionnel, sans reprise automatique de code :

- export contrôlé de la source ;
- inventaire des objets et champs ;
- mapping vers le nouveau modèle ;
- détection des doublons et données non qualifiées ;
- transformation d'unités et dates ;
- rapprochement des totaux et volumes ;
- import en staging ;
- validation et rapport d'écarts ;
- période de double lecture si nécessaire ;
- acceptation écrite du tenant ;
- archivage ou extinction de la source selon contrat.

Aucune donnée historique n'est importée comme vérité vérifiée sans provenance et contrôle.

## 36.3 Offboarding tenant

L'offboarding comporte :

1. suspension des nouvelles opérations selon le contrat ;
2. export autorisé dans des formats documentés ;
3. remise des preuves et métadonnées nécessaires ;
4. gestion des demandes de personnes et des obligations de conservation ;
5. traitement des legal holds ;
6. révocation des utilisateurs, appareils, tokens et connecteurs ;
7. purge ou anonymisation conformément aux règles applicables ;
8. expiration des sauvegardes selon calendrier ;
9. rapport de fermeture et empreintes d'export.

L'offboarding ne supprime pas des preuves ou documents soumis à une obligation légale de conservation ou à un litige légitime. Les exceptions et bases de conservation sont documentées.

---

# 37. Rétention, quotas, portabilité et offres

## 37.1 Matrice de rétention initiale

Les durées ci-dessous sont des propositions de configuration de départ, **pas des durées légales universelles**. Elles doivent être validées par le responsable du traitement, le DPO/juriste et le tenant selon finalité, base légale, contrat et obligations applicables.

| Catégorie | Proposition initiale | Traitement à l'échéance |
|---|---|---|
| Payload brut d'ingestion | 30 jours après normalisation réussie | Purge, sauf litige ou besoin technique justifié |
| Positions GPS détaillées | 90 jours par défaut | Purge ou anonymisation, sauf justification approuvée |
| Agrégats de trajectoire / statistiques | 12 mois par défaut | Réévaluation, agrégation ou anonymisation |
| Événements opérationnels | Durée choisie par tenant, valeur de départ à valider | Archivage, anonymisation ou purge |
| Dossiers, décisions et preuves | Durée déterminée par type de dossier, contrat et texte applicable | Archivage ou purge contrôlée après levée des holds |
| Documents justificatifs | Selon nature du document et durée légale/contractuelle | Expiration, archivage ou purge |
| Logs de sécurité | 12 mois de référence interne, à valider | Archivage ou purge |
| Carnet automatisé de traitement | Selon exigence juridique applicable et politique approuvée | Conservation contrôlée |
| Fichiers d'export temporaire | 7 jours de référence | Suppression automatique |
| Sauvegardes | 35 jours glissants en référence initiale, plus archives définies | Rotation sécurisée |

Toute catégorie sans durée approuvée doit être marquée `RETENTION_POLICY_REQUIRED` avant mise en production du traitement concerné.

## 37.2 Quotas techniques

Mesures par tenant :

- utilisateurs actifs ;
- entités opérationnelles ;
- stockage de fichiers ;
- volume d'imports ;
- positions et mesures télématiques ;
- nombre de devices ;
- appels API ;
- règles et modèles actifs ;
- exports simultanés ;
- taille et fréquence des travaux asynchrones.

Les quotas sont des budgets techniques et peuvent être liés à des offres commerciales de NextTransit, mais aucun quota ne doit être implémenté via une dépendance logicielle payante.

## 37.3 Dépassement de quota

Les modes sont `SOFT_LIMIT`, `HARD_LIMIT` et `THROTTLE`. Un dépassement doit être visible, journalisé et notifié. Aucun événement accepté ne doit être perdu silencieusement.

Les exports de portabilité, l'accès aux preuves, les opérations de sécurité, les demandes de droits et les obligations légales ne doivent pas être bloqués par un quota ordinaire. En cas de saturation d'ingestion, les messages sont mis en backpressure ou en quarantaine durable avec alerte.

## 37.4 Portabilité

Chaque tenant peut exporter les données autorisées en CSV/JSON, documents originaux, dictionnaire et versions, rapports, preuves et journal d'export. Les formats sont documentés ; les empreintes et l'identité de la demande sont conservées.

## 37.5 Offres et abonnement

L'offre ouvre des droits d'accès, elle ne change ni la propriété des données ni le calcul d'un KPI. Un client qui réduit son offre conserve l'accès en lecture et en export à ses données passées.

Les prix cités par la source sont des hypothèses et ne sont pas repris. Aucune source ne définit la facturation de l'abonnement ni les moyens de paiement. Un premier pilote peut être facturé hors de l'application. Le choix définitif est ouvert (O-14, O-15) et ne doit créer aucune dépendance obligatoire à un service payant.

## 37.6 Profils et abonnements candidats

La source propose sept profils de clients et trois niveaux, soit 21 abonnements. C'est une hypothèse commerciale (O-27), pas une structure de code : l'offre est une configuration de droits. Les noms d'origine commencent par « NT » ; ils seront remplacés.

| Profil source | Pour qui | Standard | Pro | Max |
|---|---|---|---|---|
| Logistics | Exploitants de flotte | FLEET Std | FLEET Pro | FLEET Max, CONTROL Pro, SIGHT Std, AUDIT Std |
| Operations | Entreprises avec flotte, stock ou chantier | CONTROL Std, FLEET Std | CONTROL Pro, FLEET Std, OPS Std | CONTROL Max, FLEET Pro, OPS Pro, SIGHT Std, DECIDE Std |
| Finance | Directions financières sans flotte | CONTROL Std | CONTROL Pro, SIGHT Std | CONTROL Max, SIGHT Pro, DECIDE Std, TAX Std |
| Assurance | Cabinets et services d'audit | AUDIT Std | AUDIT Pro | AUDIT Max, BOOKS Std, TAX Std |
| Practice | Cabinets comptables et fiscaux | BOOKS Std, TAX Std | BOOKS Pro, TAX Pro | BOOKS Max, TAX Max, CONTROL Std |
| Group | Groupes et organismes publics | CONTROL Std, AUDIT Std | CONTROL Pro, AUDIT Pro, DECIDE Std, OPS Std | CONTROL Max, AUDIT Max, DECIDE Pro, OPS Pro, SIGHT Std, FLEET Std |
| Workshop | Garages et magasins de pièces | Écrans d'atelier | Écrans d'atelier et stock | Plusieurs sites |

**Lecture pour la construction**

- **H1 vise un seul profil** : l'exploitant de flotte au niveau Standard, soit 5 à 40 véhicules, un dépôt, suivi sur papier ou tableur, sans boîtier GPS requis. Cette taille est une hypothèse de ciblage, pas une étude de marché.
- **Garages** : canal d'entrée, invités par un exploitant, pas une cible de vente au départ.
- **Groupes** : la consolidation n'est pas conçue. Un groupe voit une liste d'entités, pas des comptes consolidés (O-31).
- **Trois profondeurs sans acheteur** dans la source : SIGHT, OPS et DECIDE au niveau Max. Elles ne sont pas construites avant qu'un client existe.
- **Incohérence relevée** : le profil Finance Max contient la Fiscalité sans la Comptabilité. Elle disparaît ici, puisque le calendrier appartient à la Fiscalité (ARB-10).
- Une même fonction présente dans deux offres n'est vendue et affichée qu'une fois.

---

# 38. Feuille de route

## 38.1 Règles de livraison

- L'architecture cible est conçue dès le départ ; les capacités arrivent progressivement.
- Aucun gate n'est terminé sur la seule base d'une démonstration.
- Le développement peut être confié à plusieurs agents : un agent par module et par copie de travail, des contrats fixés avant le travail en parallèle, et un contrôle par un autre agent que l'auteur. Akram valide les règles métier, Redha la technique et la sécurité (§33.14).
- Les gates construisent le socle **en portant** le premier parcours métier. Les huit modules ne sont jamais développés en même temps.
- Un lot métier complet ne s'ouvre que si un client et des données réelles le justifient. L'aide à la décision du §3.4 fait exception : elle entre en H1 sans attendre un client, par décision du porteur du 22/12/2026.
- Un écran nouveau apporte son chapitre dans les données de démonstration, toujours marquées comme fictives.

## 38.2 Gates

| Gate | Contenu | Part métier portée | Sortie |
|---|---|---|---|
| **G0 — Cadrage** | ADR signés, ERD noyau, glossaire, modèle de menace, inventaire des données, matrice légale, liste de dépendances, capacité, qualification de la stack | Champs d'un actif, horloges, rôles du pilote, formules du lot V1 | Décisions bloquantes du chapitre 40 tranchées |
| **G1 — Fondation SaaS** | Identités, appartenance, rôles et portée, RLS, migrations, audit, packs versionnés, imports, outbox et inbox, fichiers, secrets, CI de sécurité, hors ligne (socle), trois langues et langue par défaut du tenant | Registre des actifs, import, documents, compteurs | Isolation prouvée ; un actif importé sans doublon |
| **G2 — Noyau décisionnel** | Event log, preuves, signaux, dossiers, registre et moteur de règles, calculs, KPI, décisions, registre de valeur, workflows | Anomalies, plan préventif, ordre de travail, pièce manuelle, vérification, remise en service ; six règles CAE v0 | Parcours complet, de l'anomalie au résultat mesuré |
| **G3 — Jumeau et salle de contrôle** | DT-0 et DT-1, projections, fraîcheur, salles client et SaaS, passation | Saisie mobile, tableau d'atelier, KPI du premier lot et descente au détail | Parcours complet sans télématique, par des rôles réels |
| **G4 — Traccar** | Version épinglée, instance et base dédiées, mapping, inbox, réconciliation, mode dégradé, carte | Position et compteur proposés au module Actifs | Doublons, désordre, trous et appareil inconnu testés |
| **G5 — Pack pays Algérie et trois packs sectoriels** | Sources officielles, règles datées, registres privacy, carnet, tests de non-régression | Packs transport, logistique et BTPH | Chaque règle active sourcée et relue ; même parcours réussi dans les trois secteurs |
| **G7 — Industrialisation** | Charge, sécurité, restauration, support, astreinte, entrée et sortie d'un client, export | Pilote réel | Critères du §38.5 |
| **G6 — Modèles physiques** | Registre, M1 à M6 en `SHADOW`, calibration | Aucune en H1 | Modèle par modèle, après G7 |

La numérotation d'origine est conservée pour la traçabilité. **Le chemin H1 est G0, G1, G2, G3, G5, puis G7.** G4 suit la première mise en service (porteur, 19/12/2026). L'ordre des missions vit dans `docs/gate-0/PLAN_DE_DEVELOPPEMENT.md`.

## 38.3 Lots métier

| Lot | Contenu | Condition d'ouverture | Horizon |
|---|---|---|---|
| **V1** | Actifs, Maintenance, pièce manuelle, saisie mobile, alertes P0 et DQ, rapports d'atelier | G1 engagé. Opérateur pilote nommé avant le pilote de 60 jours (G7), pas avant le développement | H1 |
| **V1B** | Contrôle de gestion léger, défini au chapitre 26 | Condition du chapitre 26 (O-11) | H1 conditionnel |
| **V2** | Stocks, Opérations | V1 utilisé au quotidien. Stocks : codes, unités, instantanés, délais et magasinier responsable. Opérations : workflow de mission confirmé, KPI et sponsor de revue nommés | H2 |
| **V3** | Comptabilité, Audit, Contrôle de gestion complet | Mapping SCF validé par un professionnel. Gestion : cinq clients sur trois clôtures mensuelles, puis un trimestre complet de prévision chez un client. Audit : une mission réelle | H2 |
| **V4** | Fiscalité | Réviseur fiscal qualifié et nommé, sources officielles vérifiées | H2 |
| **Futur** | Signaux externes, portefeuille de décisions avancé, prédiction, IA locale | Partenaire, données étiquetées, dossier d'évaluation | H2 et H3 |

## 38.4 Effort et calendrier

Estimations de la source V1.1, pour une équipe de 4 à 6 personnes à temps plein. Ce ne sont pas des engagements.

| Gate | Semaines |
|---|---:|
| G0 | 2 à 4 |
| G1 | 6 à 9 |
| G2 | 8 à 12 |
| G3 | 5 à 8 |
| G4 | 4 à 7 |
| G5 | 4 à 8 |
| G7 | 5 à 8 |
| **Total enchaîné, hors G6** | **34 à 56** |

**Trois réserves à lire avant de promettre une date.**

1. La V1.1 annonce 9 à 14 mois. Un départ en janvier 2027 mène donc entre octobre 2027 et mars 2028. Une livraison en décembre 2027 suppose le milieu ou le bas de la fourchette.
2. Cette estimation a été faite **sans les modules métier**, que la V1.1 ne décrit pas. Le lot V1 ajoute du travail dans G1, G2 et G3. L'effort total est à réestimer. L'aide à la décision des autres domaines (§3.4) n'y est pas comptée non plus.
3. Le projet prévoit deux personnes et plusieurs agents de développement. Aucune durée n'est déduite de ce choix : elle sera estimée à partir du temps réel de la première tranche livrée. Les validations juridiques et les formalités ont leur propre délai, indépendant du développement.

**Si le temps manque**, réduire dans cet ordre (G4 suit déjà la mise en service) : V1B, fonctions avancées de la salle de contrôle, passation de quart. Ne jamais réduire : isolation, sauvegarde et restauration, formalités de données personnelles, preuve et traçabilité, parcours complet sans GPS.

## 38.5 Critères de sortie du pilote

Le pilote n'est pas réussi parce que les écrans existent. Il prouve :

- un client opérationnel et isolé ;
- au moins un parcours complet sans télématique, de l'anomalie au résultat ;
- des données de provenance connue ;
- une règle validée qui produit un dossier et une décision ;
- une action exécutée et un résultat observé ;
- une mesure de valeur signée, ou explicitement non mesurable ;
- une salle de contrôle utilisée par des rôles réels ;
- une saisie terrain hors ligne synchronisée sans perte ni doublon ;
- les KPI du premier lot réconciliés avec leurs enregistrements ;
- un export et une restauration testés ;
- les conditions du §29.9 remplies et les procédures internes approuvées.

## 38.6 Le pilote de 60 jours

**Cadre.** Un seul opérateur, sa vraie flotte, niveaux N0 et N1, 60 jours. Avant le départ, on fixe par écrit la référence de départ, les dénominateurs, la personne qui mesure et le seuil de réussite (O-24).

**Déroulé**

1. Accord sur le périmètre et nom du responsable côté client.
2. Import du parc ; un identifiant unique par actif.
3. Nettoyage et classement ; compteurs, site, état et plans de départ.
4. Relevés par téléphone, code QR et imports contrôlés.
5. Anomalies, inspections et ordres de travail exécutés.
6. Revue hebdomadaire : retards, anomalies, immobilisation.
7. Fin de mois : coûts importés si disponibles, coût par actif et par unité d'usage.
8. Diagnostic de flotte et bilan à 60 jours ; décision de poursuivre ou non.

| Mesure de preuve | Définition | Condition |
|---|---|---|
| Complétude du registre | Actifs du périmètre avec identifiant, classe, site, responsable et état vérifiés ÷ actifs du périmètre | Registre rapproché avec le client |
| Respect du préventif | Entretiens faits dans la tolérance ÷ dus | Plans approuvés et relevés valides |
| Retards de préventif | Nombre et ancienneté à la date de coupure | Règles d'échéance convenues |
| Immobilisation non planifiée | Temps déclaré, rapporté à l'usage | Début et fin fiables |
| Complétude des clôtures | Ordres clos avec les preuves requises ÷ ordres clos | Liste de clôture par type de travail |
| Visibilité des coûts | Coût par actif et par unité d'usage, écart simple | Accès aux coûts, observé et estimé séparés |
| Délai de décision (ajout de l'édition 8) | Temps entre un fait et la décision | Fait et décision enregistrés dans le produit |
| Coût prévu et coût réel (ajout de l'édition 8) | Écart sur les décisions arrivées à leur revue | Coût prévu saisi au moment de décider |

| Donnée minimale | Champs | Repli |
|---|---|---|
| Actif | Identifiant, classe, dépôt, état, compteur et date, échéances de documents | Fichier CSV, formulaire, code QR |
| Maintenance | Anomalie, gravité, ouverture, clôture, type, main-d'œuvre, pièces, constat, vérification | Saisie mobile, tableur contrôlé |
| Pièces | Désignation, quantité, coût, fournisseur | Saisie dans l'ordre |
| Coûts, si disponibles | Montant, période, actif ou ordre, source, observé ou estimé | Import mensuel |
| Utilisateurs | Rôle, portée, approbateur et limite | Saisie revue par l'administrateur du client |

**Ce que 60 jours ne prouvent pas :** ni la justesse d'une prédiction, ni une baisse des pannes causée par le produit. Ils montrent la complétude, l'usage réel, le respect des plans et l'utilité perçue.

## 38.7 Rythme d'usage attendu

| Cadence | Ce qui se passe |
|---|---|
| Jour | Saisies terrain, tri des alertes, travaux exécutés |
| Semaine | Feuille d'atelier, revue des retards, imports |
| Mois | Réel publié, écarts et explications, rapport approuvé |
| Trimestre | Revue des règles, fournisseurs, prévision |
| Année | Budgets et standards, missions d'audit, obligations annuelles |

## 38.8 Après le premier lot

Rien n'est à coder ici sans nouvel accord, et aucune ligne ne retarde le premier lot (porteur, 23/12/2026).

| Quand | Travail | Ce qui le déclenche |
|---|---|---|
| Après la mise en service | Traccar, puis trajets et kilomètres mesurés, conduite, modèles physiques un par un | Boîtiers posés, conditions du §29.7, pannes réelles enregistrées |
| Après les premiers clients | API publique et premier connecteur | Le logiciel réellement utilisé par un client |
| | Connexion unique de l'entreprise, application publiée pour iPhone, facturation dans le produit | Un client qui en a besoin |
| | Test d'intrusion par un tiers | Avant un grand compte ; payant |
| | Engagements de service écrits | Plusieurs mois de mesures réelles |
| Quand un marché le demande | ISO 27001 ou SOC 2 ; hébergement, documents et devises d'un autre pays ; partenaires | Un appel d'offres, ou un premier client hors d'Algérie |

La comptabilité, la paie et les ressources humaines ne seront pas refaites : un connecteur ou un export suffit.

---

# 39. Risques et décisions d'architecture

## 39.1 Principaux risques

| Risque | Impact | Mesure de maîtrise |
|---|---|---|
| Universalité trop ambitieuse | Retard de lancement | Un seul parcours commun, trois packs de configuration, aucun code propre à un secteur |
| ERD incomplet | Refonte du schéma | ERD Gate 0 et migrations revues avant code |
| RLS contournée dans les workers | Fuite inter-tenant | Pattern transactionnel, tests 50 cas à chaque merge |
| Moteur règles sous-estimé | Règles incohérentes | Sous-projet et gate propres, golden datasets |
| Workflow trop complexe | Retards et états incohérents | Machine à états contrôlée, version d'instance figée |
| Webhook Traccar perdu | Données incomplètes | Inbox durable, retry, dead-letter, API reconciliation |
| Twin trop ambitieux | Coût et retard | DT-0/DT-1 avant simulation et 3D |
| Modèle physique non calibré | Faux diagnostic | Shadow, mesure d'incertitude, calibration terrain |
| Dérive réglementaire | Non-conformité | Source officielle, double revue, tests temporels |
| Dépendance payante / open-core | Coût ou verrouillage | Whitelist, contrôle de licence, remplacement |
| Rétention excessive | Risque privacy | Matrice, durée par finalité, purge et legal hold |
| Control Room seulement analytique | Faible adoption | Quart, passation, escalade et assignation |
| Données de calibration indisponibles | Gate 6 bloqué | Accord pilote et plan de collecte préalable |
| Migration mal préparée | Perte de confiance tenant | Projet de données séparé, double-run et rapprochement |
| Capacité non mesurée | Dégradation production | Palier de charge et benchmark reproductible |
| Huit modules engagés en même temps | Rien d'utilisable à temps | Lots V1 à V4 ouverts un par un, sur preuve client |
| Socle construit sans parcours métier | Plateforme vide | Chaque gate porte une part du lot V1 |
| Formalités ANPDP tardives | Mise en service bloquée | Démarrage au Gate 0, conditions du §29.9 |
| Horloges d'immobilisation mal définies | KPI contestés | Définition signée avec le pilote avant codage |
| Conflits hors ligne | Donnée terrain perdue ou écrasée | Politique par entité, conflit visible |
| Coûts ou activité peu fiables | Faux écarts de gestion | V1B conditionnel ; données insuffisantes affichées |
| Contenu fiscal ou comptable non validé | Erreur légale chez le client | Réviseur nommé ; règle non confirmée sans effet |
| KPI utilisés pour juger des personnes | Rejet, risque juridique | Niveau équipe, principe 16, analyse privacy |
| Équipe plus petite que l'hypothèse | Retard | Réestimation au Gate 0 et ordre de réduction du §38.4 |
| PostgreSQL 19 trop récent | Incompatibilité | Qualification au Gate 0, repli 18.x |
| Compteurs non saisis par le terrain | Aucune échéance fiable | Trois gestes, relevé au plein, rappel, marque périmé visible |
| Premier import incomplet, sans responsable | Projet bloqué dès le départ | Propriétaire par source, préparation des données facturée et planifiée |
| Trop d'alertes | Alertes ignorées | Budget de cinq critiques ouvertes, revue trimestrielle, retrait des règles inutiles |
| Résultats non enregistrés | Aucun apprentissage | Issue obligatoire à la clôture, sponsor côté client |
| Réviseur fiscal unique | Goulot et dépendance | Nombre de règles plafonné, suppléant désigné |
| Seuils par défaut pris pour des normes | Mauvaises décisions | Marque HYPOTHÈSE, réglage avec le client |
| Huit domaines qui deviennent huit logiciels | Rien de fini, rien de vendu | Trois règles au plus par domaine, pièces communes, limites du §3.4 |
| Produit pris pour un logiciel de maintenance | Mauvaise comparaison, mauvais prix | Dossier, décision et résultat montrés aussi sur un contrat |
| Marge ou trésorerie prise pour un résultat comptable | Décision fausse | Mots « observée » et « prévue », part non rattachée affichée |
| Dépenses incomplètes prises pour un coût réel | Équipement jugé à tort | Part renseignée à côté de chaque coût |
| Saisie perdue sur le téléphone du chauffeur | Confiance perdue sur le terrain | Envois en attente toujours visibles, essai sur de vrais téléphones |
| Prédictions vendues avant d'être vérifiées | Promesse non tenue | Fausses alertes et pannes manquées mesurées d'abord |
| Code nombreux que personne ne relit | Défauts cachés | Contrôle séparé et garanties du §33.14 |

## 39.2 Décisions proposées à confirmer au Gate 0

État au 23/12/2026 : toutes acceptées le 20/12/2026, sauf ADR-009, qui attend l'essai du stockage. ADR-019 a été révisée le 23/12/2026 (ARB-74), sa fusion valant accord. Le registre signé est `docs/adr/README.md`.

| ID | Décision | Recommandation |
|---|---|---|
| ADR-001 | Event sourcing ou event log | Event log append-only + projections reconstructibles |
| ADR-002 | Architecture | Monolithe modulaire, extraction mesurée |
| ADR-003 | Moteur de règles | Évaluateur déclaratif interne TypeScript, DMN-light |
| ADR-004 | Workflow | Moteur interne de machines à états, définitions versionnées |
| ADR-005 | Tenant identity | Identité globale + memberships, pas de user.tenant_id nullable |
| ADR-006 | Isolation DB | RLS FORCE + contexte SET LOCAL par transaction |
| ADR-007 | Télématique | Traccar self-hosted, base séparée, webhook + réconciliation API |
| ADR-008 | Twin | DT-0/DT-1 en H1, simulation après validation |
| ADR-009 | Stockage objet | S3 auto-hébergé, SeaweedFS OSS éligible sous whitelist stricte |
| ADR-010 | Queue/cache | Valkey + BullMQ après test de compatibilité |
| ADR-011 | Version Node | Node 26 Active LTS après qualification du stack |
| ADR-012 | DB métier | PostgreSQL 19.x + PostGIS 3.7.x, partitionnement basé sur mesure |
| ADR-013 | Données historiques | Migration de données uniquement, jamais de code implicite |
| ADR-014 | Legal publication | Validation juridique et métier humaine obligatoire |
| ADR-015 | H3 AI | Trois agents candidats spécifiés, activation après dossier de sécurité et d'évaluation |
| ADR-016 | Migrations de schéma | `dbmate` ; migrations vers l'avant seulement, revues et testées sur base vide et restaurée |
| ADR-017 | Modules métier | Un dossier par module, contrats publiés, frontières contrôlées en CI |
| ADR-018 | Outbox | Écriture dans la transaction métier ; consommateurs idempotents ; rejeu testé |
| ADR-019 | Hors ligne | Application web installable, UUID client, version de base, conflit explicite. La même peut être publiée pour Android dans une enveloppe (ARB-74) |
| ADR-020 | Montants | `NUMERIC` avec décimales et devise ; arrondi documenté |
| ADR-021 | Portée du chaînage | Événements significatifs par tenant ; télématique scellée par lot |
| ADR-022 | Registre des KPI | Formule unique, versionnée, propriétaire unique ; les autres modules affichent en lecture |
| ADR-023 | Registre réglementaire | Commun aux règles légales et fiscales ; publication distincte de l'applicabilité |
| ADR-024 | Extension de séries temporelles | Pas de TimescaleDB en H1. Aucune table partitionnée au départ (ARB-76) ; partitionnement natif PostgreSQL si une mesure le demande ; réexamen dès H2 sur résultat de test de charge, avec revue de la licence des fonctions utilisées (ARB-25) |
| ADR-025 | Version de TypeScript | 6.0 au départ ; 7 quand NestJS et `typescript-eslint` l'accepteront |

---

# 40. Décisions ouvertes

Les échéances sont données par gate ou par lot, car aucun calendrier n'est engagé tant que O-05 est ouverte. Les décideurs sont proposés ; le porteur les confirme. « Sortie du Gate 0 » veut dire : sans réponse, G1 ne commence pas.

## 40.1 Décisions bloquantes pour le démarrage

| ID | Question | Ce qui est bloqué | Recommandation | Décideur | Échéance |
|---|---|---|---|---|---|
| **O-01** | Quels secteurs et quel client pilote ? | Rien en développement ; le pilote de 60 jours attend un client nommé | **Décidé le 19/12/2026 :** transport, logistique et BTPH, avec compteurs kilométriques et horaires. Le client pilote est cherché avec un MVP opérationnel | Porteur | Client nommé avant le pilote (G7) |
| **O-02** | Reprendre ou non certains modules de l'ancien dépôt ? | — | **Décidé le 19/12/2026**, sur trois fiches : logique et tests des règles CAE gardés, code réécrit ; chaîne Traccar réécrite au Gate 4 ; logo, cadran, couleurs et polices repris | Porteur et technique | Close |
| **O-03** | Quand commence et finit une immobilisation ? Quelle tolérance pour le préventif ? | Rien ; FL-01 ventilé et FL-02 portent la marque HYPOTHÈSE | **Adopté le 19/12/2026 comme HYPOTHÈSE :** un arrêt planifié qui déborde devient non planifié à partir de la fin prévue ; préavis et tolérance selon SD-12 ; remise en service par le chef d'atelier | Responsable métier, puis premier client | Accord du client avant le pilote |
| **O-04** | Où héberger, et qui accomplit les formalités ANPDP ? | Toute donnée réelle, donc le pilote (§29.9) | Hébergement en Algérie, juriste et délégué désignés dès le Gate 0 | Porteur et juriste | Démarches lancées au Gate 0, terminées avant le pilote |
| **O-05** | Quels moyens, à quel temps ? | Toute date engagée | **En partie :** deux personnes et un développement à plusieurs agents. Le temps hebdomadaire de relecture reste à préciser | Porteur | Estimation après la première tranche |

## 40.2 Décisions à prendre pendant le Gate 0

| ID | Question | Proposition de départ | Décideur | Échéance | Ce qui est bloqué |
|---|---|---|---|---|---|
| **O-07** | Arbre d'organisation et rôles du client pilote | **Adopté le 19/12/2026 comme HYPOTHÈSE**, à confirmer par le premier client. Arbre du §6.7 et rôles du §31.5 | Porteur et client pilote | Sortie du Gate 0 | Droits d'accès, G1 |
| **O-08** | Champs obligatoires d'un actif | **Adopté le 19/12/2026 comme HYPOTHÈSE**, à confirmer par le premier client. Identifiant interne, classe, entité juridique, dépôt, état, type de compteur | Responsable de parc pilote | Sortie du Gate 0 | Registre et import, G1 |
| **O-09** | Politique de conflit hors ligne par entité | **Adopté le 19/12/2026 comme HYPOTHÈSE**, à confirmer par le premier client. Ajout libre pour anomalies, photos et relevés ; conflit explicite pour les états ; réseau exigé pour les approbations | Technique et chef d'atelier pilote | Sortie du Gate 0 | Saisie terrain (§9.6), G1 et G3 |
| **O-10** | Indicateurs AM-01, AM-04, AM-05 et cibles | **Approuvés le 19/12/2026**, sans cible par défaut ; à confirmer par le premier client | Porteur et client pilote | Sortie du Gate 0 | Rien ; les trois indicateurs sont approuvés |
| **O-12** | Organisation des cabinets comptables et d'audit (ARB-24) | **Principe adopté le 19/12/2026.** Un cabinet est un tenant, chaque dossier une organisation | Porteur et technique | Sortie du Gate 0 pour le principe, V3 pour le détail | Schéma des tenants, G1 |
| **O-16** | Récupération de compte et délivrabilité des messages | **Adopté le 19/12/2026.** Parcours du §35.6 et voie de secours journalisée ; serveur d'envoi à choisir avec O-04 | Technique | Sortie du Gate 0 | Ouverture de comptes réels |
| **O-20** | Seuils des règles CAE v0 | Valeurs de départ du pack sectoriel, mode observation au départ | Client pilote | Avant l'activation des règles, G2 | Règles CAE en observation seulement |
| **O-21** | Sens de « 12.2027 » dans le titre | **Confirmé le 19/12/2026 :** échéance visée pour le produit, pas date de publication | Porteur | Close | Libellé de la version |
| **O-25** | Priorité entre deux sources de compteur et limites de fraîcheur | **Adopté le 19/12/2026 comme HYPOTHÈSE**, à confirmer par le premier client. Source de niveau le plus élevé et encore fraîche ; écart signalé, jamais écrasé ; limites du §7.4 | Technique et client pilote | Sortie du Gate 0 | Échéances préventives, DQ-01, G2 |

**Préparées au Gate 0, prises plus tard dans H1**

| ID | Question | Proposition de départ | Décideur | Échéance | Ce qui est bloqué |
|---|---|---|---|---|---|
| **O-11** | Le pilote a-t-il des coûts et une activité mensuels fiables ? | Vérifier sur trois mois réels | Porteur et contrôleur du client | Après trois mois de données | Lot V1B seulement |
| **O-17** | Durées de conservation | Tableau du §37.1 | Juriste | Avant toute donnée réelle | Import de données réelles (§29.9) |
| **O-24** | Référence de départ et seuil de réussite du pilote | Les huit mesures du §38.6 : six d'origine, deux ajoutées par l'édition 8 | Porteur et client pilote | Avant le premier jour du pilote | Démarrage du pilote |
| **O-26** | Canaux SMS et WhatsApp | Application et e-mail en H1. Un canal payant reste une option du client, jamais une dépendance (§4.2) ; coût, consentement et modèles de message à étudier | Porteur | Après H1, sauf demande du pilote | Rien en H1 |
| **O-35** | Qui relit les termes métier en arabe et en anglais ? | Une personne du métier par langue ; liste des termes préparée avec le glossaire au Gate 0 | Porteur | Avant l'ouverture à un client réel | Livraison des parcours dans la langue non relue |

## 40.3 Décisions à prendre avant un lot ultérieur

| ID | Question | Décideur | Échéance et ce qui est bloqué |
|---|---|---|---|
| **O-14** | Noms, contenu et prix des offres | Porteur | Commercialisation |
| **O-15** | Facturation de l'abonnement et moyens de paiement | Porteur | Commercialisation |
| **O-18** | Professionnel qui valide le mapping SCF | Porteur | V3 |
| **O-19** | Réviseur fiscal nommé et procédure de publication | Porteur | V4 |
| **O-23** | Workflow de mission réellement attendu par un client | Client et porteur | V2 |
| **O-27** | Profils, niveaux et abonnements du §37.6, fonctions présentes dans deux offres | Porteur | Commercialisation |
| **O-28** | Conservation des papiers de travail, seuils légaux d'audit, normes algériennes d'audit applicables ; auditeur relecteur à nommer | Professionnel de l'audit | V3 |
| **O-29** | Vérification des 30 règles candidates sur texte officiel, puis validateur des calculateurs | Réviseur fiscal (O-19) | V4 |
| **O-30** | Gouvernance de l'IA : usage, propriétaire, évaluation, abstention, retour arrière | Porteur et technique | Tout modèle visible d'un client |
| **O-31** | Consolidation entre plusieurs entités, à concevoir avec un groupe client | Porteur et groupe client | Toute offre de groupe |
| **O-32** | Boîtiers GPS et équipements radio : importation, homologation, règles des télécommunications | Porteur et spécialiste | Toute fourniture ou recommandation de matériel |
| **O-33** | Contrôle opérations et comptabilité allégé (carburant et pièces) pour un exploitant, distinct du T6 complet de l'Audit | Porteur | V3 |
| **O-34** | Analyse de transfert pour Flespi : lieu d'hébergement, données, contrat, formalité éventuelle. Le principe du secours est décidé (ARB-52) | Juriste | Avant d'activer Flespi sur les données d'un client réel ; ne bloque ni le développement, ni les essais |

## 40.4 Décisions closes par l'édition 2

| ID | Réponse |
|---|---|
| **O-06** | Niveaux définis par la source et repris au §7.4 |
| **O-13** | T7 est le test de séparation des tâches (ARB-26) |
| **O-22** | Les trois documents ont été fournis et intégrés (annexe I.3) |

## 40.5 Décisions ouvertes pendant la construction

| ID | Question | Proposition de départ | Décideur | Échéance et ce qui est bloqué |
|---|---|---|---|---|
| **O-36** | Compte d'un chauffeur sans adresse e-mail | Identifiant donné par le client, activation par code QR valable une fois, blocage à distance ; aucun droit privilégié | Redha | Application du chauffeur |
| **O-37** | Un plein déclaré par le chauffeur compte-t-il tout de suite dans les coûts ? | Non : après accord du responsable de parc, « à vérifier » en attendant | Akram | Application du chauffeur |
| **O-38** | Panne saisie sans réseau : quand commence l'arrêt ? | À l'heure validée sur le téléphone, avec l'heure de réception à côté | Akram | Application du chauffeur |
| **O-39** | Suivi par conducteur : déclaration ou autorisation, et texte d'information | Fonction éteinte en attendant | Juriste, par Akram | Activation chez un client réel |
| **O-40** | Effacement du nom d'une personne physique, cliente ou fournisseur | À écrire avec le juriste | Juriste, par Akram | Avant toute donnée réelle |
| **O-41** | Licence LGPL d'une bibliothèque contenue dans Valhalla | Service séparé et non modifié | Redha | Essai et livraison des distances |
| **O-42** | Gravité, responsable et délai des neuf règles croisées ; sept règles de l'annexe J fondues dans les règles CAE | Valeurs proposées en observation | Akram | Alertes au client |
| **O-43** | Accès d'un tiers au passeport de l'équipement | Contrôle de sécurité avant tout code | Redha | Passeport de l'équipement |
| **O-44** | Stockage des fichiers, antivirus, lecteur XLSX, outils PDF et Excel | À choisir avant la mission concernée | Redha | Pièces jointes, import XLSX, rapports |
| **O-45** | Module propriétaire des factures clients et des obligations de l'entreprise | À nommer avant la première mission | Redha | Missions 3.27 et 3.34 |
| **O-46** | Marge observée : montants hors taxes ou toutes taxes comprises | Demander sa convention au client et l'afficher ; inconnue, la marge le dit | Akram | Marge par contrat ou chantier |

Une décision prise est datée, signée et reportée dans la version suivante du document.

---

# 41. Glossaire

| Terme | Définition normative |
|---|---|
| Tenant | Espace logique d'isolation et de gouvernance d'une entreprise cliente |
| Organization | Entité juridique ou organisationnelle rattachée à un tenant |
| Business Unit | Unité de responsabilité ou d'activité dans une organisation |
| Domain | Domaine métier regroupant objets, processus et règles |
| Process | Suite d'activités et de responsabilités conduisant à un résultat |
| Operational Entity | Identité commune d'un objet physique, logique ou organisationnel suivi ou contrôlé |
| Event | Fait horodaté, sourcé et enregistré |
| Evidence | Ensemble figé et vérifiable d'éléments servant à soutenir une évaluation ou décision |
| Signal | Résultat significatif d'une évaluation déterministe ou modèle |
| Alert | Notification adressée à un utilisateur ou système au sujet d'un signal/échéance |
| Exception | Écart à une règle, politique ou qualité attendue |
| Correlation | Lien explicite entre plusieurs signaux selon une logique documentée |
| Control Case | Dossier de traitement regroupant signaux, preuves, responsabilités, décision, action et résultat |
| Rule | Condition déterministe versionnée évaluée sur des entrées qualifiées |
| Policy | Ensemble de contraintes et délégations qui gouvernent une action ou décision |
| Workflow | Procédure versionnée avec états, transitions, rôles et échéances |
| Decision | Choix explicite, justifié et autorisé |
| Action | Travail ou opération déclenché par une décision |
| Outcome | Résultat observé après une action |
| Learning | Retour mesuré permettant de proposer une amélioration contrôlée |
| Digital Twin | Représentation numérique versionnée d'une entité, d'un site ou d'un processus |
| Control Room | Interface de supervision, responsabilité, coordination et action |
| Control Plane | Plan d'administration de la plateforme SaaS |
| Tenant Plane | Plan de données et d'exploitation de chaque client |
| RLS | Row-Level Security, isolation par ligne en base de données |
| RUL | Remaining Useful Life, durée de vie utile restante estimée |
| VHI | Vehicle/Asset Health Index, indice agrégé d'état accompagné de couverture et d'incertitude |
| CUSUM | Méthode de détection séquentielle de dérive cumulative |
| Page-Hinkley | Méthode de détection de changement de moyenne/dérive |
| EWMA | Moyenne mobile exponentielle d'un signal |
| SoD | Segregation of Duties, séparation des tâches |
| SLO | Service Level Objective, objectif technique mesuré |
| RPO | Recovery Point Objective, perte de données maximale visée |
| RTO | Recovery Time Objective, délai de reprise visé |
| Nature d'une valeur | Origine du chiffre : observé, déclaré, calculé, estimé, prédit, configuré, réparti, désiré |
| N0 à N3 | Niveaux de source : manuel, assisté, suivi par GPS, connecté ; équivalents de T0 à T3 dans la source |
| P0 à P3 | Classes d'alerte : échéance et limite, condition mesurée, risque historique, prédiction |
| T1 à T8 | Tests du journal comptable ; T6 compare opérations et comptabilité, T7 vérifie la séparation des tâches |
| Précision vérifiée | Alertes confirmées ÷ alertes dont l'issue est établie |
| Abstention | Réponse explicite « pas de conclusion », avec la donnée manquante |
| Dossier de décision | Enregistrement en sept étapes, du déclencheur au résultat |
| Siège | Droit commercial d'utilisation ; ne donne aucun accès par lui-même |
| Obligation | Échéance fiscale ou légale d'un client, issue d'une règle publiée |
| Module | Frontière de code et de propriété des données |
| Pack | Pack de configuration versionné, **pays** ou **sectoriel** (§6.4) ; jamais une offre commerciale |
| Lot | Ensemble de fonctions métier livré à un client, V1 à V4 ; V1B est le contrôle de gestion léger |
| Gate | Étape de construction du socle, G0 à G7, avec une preuve de sortie |
| Confiance causale | Solidité de la cause écrite par une personne : inconnue, possible, étayée, confirmée |
| Solidité de la décision | Force du choix proposé, donnée et motivée par une personne : faible, moyenne, forte |
| Résultat figé | Valeur d'un indicateur gardée avec sa version et toutes ses lignes, parce qu'un dossier ou un rapport l'a citée |
| Règle croisée | Règle qui rapproche deux faits de domaines différents et signale une contradiction à vérifier |
| Marge observée | Recettes moins dépenses rattachées, sans répartition ; ce n'est pas un résultat comptable |
| Tiers | Client ou fournisseur de l'entreprise |
| Registre des exceptions | Écran des contrôles échoués, données incohérentes, seuils dépassés et dossiers sans suite |
| Seuil par défaut (SD) | Valeur de départ marquée HYPOTHÈSE, listée à l'annexe P, à confirmer par le client |
| Offre | Ensemble commercial de droits d'accès |
| Portée (rôle × nœud) | Droits d'un rôle limités à un nœud de l'organisation |
| Outbox | Table d'événements écrite dans la même transaction que la donnée métier |
| Projection | Vue reconstruite à partir des faits et des tables propriétaires |
| Instantané | Copie figée d'une population, avec empreinte, pour un contrôle |
| Remise en service | Autorisation technique d'utiliser à nouveau un actif réparé |
| Standard | Prix ou quantité de référence approuvé, versionné |
| Enveloppe | Ressource qu'un responsable est autorisé à engager |
| Pont d'écart | Décomposition arithmétique d'un écart, résidu compris |
| Contrôlabilité | Capacité à agir sur la cause d'un écart ; ne désigne pas une faute |
| Constat | Conclusion d'audit revue et émise ; une exception n'en est pas un |
| CAE | Contrôle des Actifs et de l'Exploitation, nom du moteur de règles de NextTransit |
| SCF | Système comptable financier algérien |
| ANPDP | Autorité nationale algérienne de protection des données à caractère personnel |
| ADR | Décision d'architecture écrite et signée |

---

# 42. Références

Les références sont une base documentaire initiale. Les liens et versions doivent être revérifiés avant une release, et les obligations juridiques validées pour le tenant et le traitement concernés.

## 42.1 Sources juridiques algériennes

- **[J1]** Journal officiel de la République algérienne, n° 48 du 24 juillet 2025, loi n° 25-11 modifiant et complétant la loi n° 18-07 : https://www.joradp.dz/FTP/jo-francais/2025/F2025048.pdf
- **[J2]** Loi n° 18-07 du 10 juin 2018 relative à la protection des personnes physiques dans le traitement des données à caractère personnel : https://www.aece.dz/static/docs/Loi_n_18-07.pdf
- **[J3]** Portail du droit algérien, Ministère de la Justice : https://droit.mjustice.gov.dz/

## 42.2 Sources Traccar et données

- **[T1]** Traccar — Forwarding et limites de retry : https://www.traccar.org/forward/
- **[T2]** Traccar — API : https://www.traccar.org/traccar-api/
- **[T3]** Traccar — PostgreSQL : https://www.traccar.org/postgresql/
- **[T4]** Traccar — Version officielle courante consultée (6.18.1) : https://www.traccar.org/download/ ; versions archivées : https://www.traccar.org/old-versions/
- **[T5]** Traccar — Optimisation : https://www.traccar.org/optimization/

## 42.3 Sources techniques et licences

- **[S1]** Node.js — Release schedule : https://github.com/nodejs/Release
- **[S2]** PostgreSQL — Release 19 (19 novembre 2026) : https://www.postgresql.org/about/news/postgresql-19-released-3449/ ; politique de versioning : https://www.postgresql.org/support/versioning/
- **[S3]** PostgreSQL — Row Security Policies : https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- **[S10]** PostGIS 3.7.0 — compatibilité PostgreSQL 14–19 : https://www.postgis.net/2026/10/PostGIS-3.7.0/
- **[S11]** Node.js — calendrier des releases et statut Active LTS 26.x : https://github.com/nodejs/Release
- **[S4]** BullMQ — Supported datastores / Valkey : https://docs.bullmq.io/
- **[S5]** Valkey — project and license : https://valkey.io/topics/introduction/
- **[S6]** SeaweedFS — Apache License 2.0 : https://github.com/seaweedfs/seaweedfs/blob/master/LICENSE
- **[S7]** MapLibre GL JS — source and license : https://github.com/maplibre/maplibre-gl-js
- **[S8]** OpenStreetMap — copyright and license : https://www.openstreetmap.org/copyright
- **[S9]** OpenTelemetry : https://opentelemetry.io/

**Date de vérification initiale de ces références : 19 décembre 2026.** Une référence technique n'est pas une preuve de compatibilité de l'ensemble du stack ; celle-ci doit être démontrée au Gate 0 par les tests de build, d'intégration et de licence.

## 42.4 Sources internes

- Référentiel maître Greenfield V1.1 consolidé, 19 décembre 2026.
- NextTransit IT Developer Instructions v1, 5 décembre 2026 : README et documents 00 à 08.
- NextTransit Building Architecture, Learning Loops & Module Blueprint v1.0, 2 décembre 2026.
- NextTransit IT Architecture & Development Handoff v1.0, 4 novembre 2026.
- NextTransit Platform Experience Specification v3.0, 31 octobre 2026.

## 42.5 Règle de lecture des références

Les liens [J1] à [J3], [T1] à [T5] et [S1] à [S11] viennent de la V1.1. Les textes [J1] et [J2], les pages de versions de Node.js, PostgreSQL, PostGIS et Traccar, et la page de renvoi de Traccar ont été relus pour ce document. Les autres liens sont repris sans nouvelle vérification.

---

# 43. Validation

La validation de ce document confirme l'acceptation :

- des arbitrages ARB-01 à ARB-37 et des décisions ARB-38 à ARB-58 du chapitre 2 ;
- du périmètre H1 : socle, Actifs, Maintenance, boucle de décision, saisie hors ligne, salle de contrôle, pack pays Algérie, trois packs sectoriels (transport, logistique, BTPH) ;
- du principe « une donnée, un seul module propriétaire » ;
- de l'isolation stricte des clients et des tests bloquants ;
- du fonctionnement complet sans télématique ;
- de la responsabilité humaine sur la sécurité, le droit, la fiscalité, la comptabilité et l'audit ;
- de l'absence de dépendance logicielle payante obligatoire ;
- du nouveau dépôt, ouvert après les décisions du Gate 0 ;
- de la livraison par gates et par lots ;
- du pilote de 60 jours et de ses six mesures comme épreuve du premier lot.

Elle ne vaut ni validation juridique, ni validation fiscale ou comptable des contenus futurs.

| Validation | Nom et fonction | Décision | Date |
|---|---|---|---|
| Porteur du produit | Farsi Mohamed Akram, porteur du projet | Approuvé | 19/12/2026 |
| Architecture et technique | Farsi Mohamed Redha | Approuvé | 19/12/2026 |
| Sécurité et exploitation | Farsi Mohamed Redha | Approuvé | 19/12/2026 |
| Référent juridique Algérie | Farsi Mohamed Akram | Approuvé | 19/12/2026 |
| Responsable métier pilote | Farsi Mohamed Akram | Approuvé | 19/12/2026 |
| Professionnel comptable et fiscal (avant V3 et V4) | Farsi Mohamed Akram | Approuvé | 19/12/2026 |

**DOCUMENT APPROUVÉ COMME BASE DU GATE 0.** Les accords des deux valideurs ont été confirmés par écrit dans le fil du projet le 19/12/2026, par la personne qui le conduit. Ils ne ferment pas les décisions ouvertes du chapitre 40 : G1 ne commence pas tant que les décisions à échéance « sortie du Gate 0 » ne sont pas prises.

**Édition 8.** Elle reporte des décisions déjà prises par le porteur et des choix livrés par des demandes de fusion qu'il a acceptées. La fusion de cette édition par le porteur vaut accord sur le report de ARB-59 à ARB-77. ARB-75 reste **PROPOSÉ**. Ce que le §2.3 renvoie à Akram, à Redha ou à un juriste, ou marque « à confirmer », reste ouvert. Aucune décision du chapitre 40 n'est fermée. Les signatures ci-dessus ne changent pas ; les deux mesures ajoutées au §38.6 n'en faisaient pas partie.

---

# ANNEXES

# Annexe A — ERD logique

Cette annexe complète le chapitre 8. Elle définit les groupes logiques et les règles d'intégrité obligatoires avant la première migration.

## A.1 Identité et appartenance

```text
user_identity 1---N tenant_membership N---1 tenant
user_identity 1---N credential
user_identity 1---N session
tenant 1---N organization
organization 1---N business_unit
organization 1---N site
```

`user_identity` est global. `tenant_membership` porte `tenant_id`, `user_id`, statut, dates et méthode d'invitation. Les rôles sont attribués par portée via `user_role` et `scope_grant`. Les administrateurs SaaS appartiennent à un modèle de rôle du Control Plane distinct.

## A.2 Structure métier et sémantique

```text
tenant
  └── organization
       ├── business_unit
       ├── site
       ├── domain ── process
       └── operational_entity            (un seul rattachement de responsabilité)
            ├── asset / vehicle / machine / shipment / contract ...
            └── entity_relation ──> domain, process, autre entité (relation datée)
```

Chaque sous-type possède une clé étrangère unique vers `operational_entity`. Les champs spécifiques restent typés. `entity_attribute` est réservé aux extensions déclaratives validées par schéma.

## A.3 Ingestion, événement et preuve

```text
source_system
   └── ingestion_batch
        └── source_record
             └── idempotency_ledger
                  └── event_log
                       ├── evidence
                       ├── rule_evaluation
                       └── twin_state_history
```

La table `idempotency_ledger` garantit la déduplication globale du tenant/source. `event_log` est append-only et peut être partitionné après benchmark. Les preuves figent les entrées utiles à une décision.

## A.4 Règle, décision et action

```text
regulatory_source → regulatory_text → regulatory_version → regulatory_article
                                           |
rule_registry → rule_version ← rule_legal_reference
       |
rule_evaluation → signal → correlation → control_case
                                      |         |
                                      |         ├── case_evidence
                                      |         ├── decision → decision_approval
                                      |         ├── action → action_execution
                                      |         └── outcome → value_ledger / learning_feedback
```

Toutes les relations tenant-scoped valident l'appartenance commune au tenant. Les versions globales de packs/règles ne contiennent pas de données tenant ; l'activation est portée par une table tenant-scoped.

## A.5 Workflow et modèle

```text
workflow_definition → workflow_version → workflow_instance
                                            ├── workflow_task
                                            └── workflow_transition

model_registry → model_version → model_run → outcome / evidence
```

Les instances et transitions sont tenant-scoped. Chaque décision mémorise les versions exactes de règle, policy, calcul et modèle utilisées.

## A.6 Télématique et twin

```text
device → device_mapping → operational_entity
  └── telemetry_inbox → gps_position / telemetry_measurement
                               |
                         twin_state_history → twin_state_current
```

`device_mapping` est contrôlé côté serveur et historisé par période. `twin_state_current` est une projection reconstruisible ; l'historique et les preuves conservent les faits utilisés.

## A.7 Privacy et exploitation

```text
processing_register → processing_activity_log
retention_policy → legal_hold
user_identity → data_subject_request
data_breach → remediation evidence
shift → shift_handover → control_room_queue
usage_meter → quota_definition → quota_event
```

Les journaux de traitement personnel ne remplacent pas les journaux de sécurité ; leurs finalités et accès sont distincts.

## A.8 Contraintes obligatoires avant migration V1

1. Matrice des tables GLOBAL / TENANT / SHARED / TECHNICAL.
2. `tenant_id NOT NULL` sur toutes les données tenant.
3. RLS FORCE pour toutes les tables tenant-scoped.
4. Clés étrangères composites pour empêcher les associations inter-tenant.
5. Index tenant-first sur les requêtes métier ; index supplémentaires selon `EXPLAIN ANALYZE`.
6. Idempotency ledger stable, distinct des tables partitionnées.
7. Tables append-only protégées par permissions et triggers.
8. Contrainte de version optimiste sur objets modifiables.
9. Tous les changements de statut critiques via commandes métier contrôlées.
10. Tests de migration vide, tenant A/B, et restore avant release.

## A.9 Compléments du présent document

```text
commande métier → table propriétaire + outbox_event (même transaction) → event_log → projections
kpi_definition → kpi_version → kpi_result → kpi_input_link (inclus / exclus)
decision_right → approval_limit → delegation
device_client → sync_operation → sync_conflict
guest_link → guest_access_log
offer → offer_version → subscription → entitlement
```

**Commercial, indicateurs et dossiers (édition 8)**

```text
third_party 1---N contract            contract 1---1 operational_entity
expense N---1 contract (par le code)  expense N---0..1 asset
control_case N---1 (asset | org_node | contract)
kpi_definition 1---N kpi_version      kpi_setting (cible et responsable, ajout seul)
kpi_result 1---N kpi_input_link       case_item N---0..1 kpi_result
```

Le calcul d'un indicateur et son résultat figé forment une seule ligne : `kpi_run` n'existe pas.

**Module Actifs (H1)**

```text
asset 1---1 operational_entity        asset N---1 asset_class
asset 1---N asset_identifier          asset 1---N asset_assignment (daté)
asset 1---N asset_document            asset 1---N meter_reading
asset 1---N asset_movement            asset 1---N asset_valuation_reference
```

**Module Maintenance (H1)**

```text
defect N---1 asset                    inspection N---1 asset
service_plan 1---N maintenance_task   work_order N---1 asset
work_order 1---N work_order_operation, labour_entry, part_requirement, repair_finding
work_order 1---N verification_checklist, work_order_status_history, maintenance_cost_detail
work_order 1---N technical_release    downtime_event N---1 asset
```

Contraintes propres : unicité d'un identifiant par tenant et par type tant qu'il est actif ; un relevé corrigé crée un relevé lié, sans écraser l'ancien ; une seule période d'immobilisation ouverte par actif ; la clôture d'un ordre de travail exige ses éléments obligatoires.

---

# Annexe B — Catalogue des 134 indicateurs

**Lecture.** 97 indicateurs viennent de la source et gardent leur identifiant et leur formule, sauf FL-08 et FL-09, précisés par l'édition 8 (ARB-62) : 80 au titre des modules, 5 de qualité des données, 6 de décision, 6 de signaux externes. 37 sont des ajouts **PROPOSÉS** par la source elle-même : ils ne s'activent qu'après approbation (O-10). L'édition 8 en ajoute un, DP-01 (B.10), hors de ce compte. Les définitions tranchées sont au §16.4. « Offre » reprend le niveau de la source (Std, Pro, Max), à confirmer (O-14). Nature : C calculé (`DERIVED`), E estimé (`ESTIMATED`), G configuré (`CONFIGURED`).

Aucune cible par défaut n'est fournie. Les seuils présents dans une formule viennent de la source et restent configurables. Les seuils de revue et les réglages de départ sont regroupés à l'annexe P.

## B.1 Actifs, maintenance et pièces, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| FL-01 | Disponibilité | Jours-véhicule disponibles ÷ jours-véhicule de la période ; immobilisation planifiée et non planifiée à part | C | États de l'actif (N0 ou mieux) | Std | Actifs | V1 |
| FL-02 | Immobilisation non planifiée | Somme des jours de « déclaré indisponible » à « remis en service » sans créneau planifié ; nombre d'événements | C | États, ordres de travail | Std | Actifs | V1 |
| FL-03 | Respect du préventif | Entretiens faits dans la tolérance ÷ entretiens dus ; tolérance 10 % de l'intervalle ou 7 jours | C | Plans, compteurs, ordres | Std | Maintenance | V1 |
| FL-04 | Préventif en retard | Entretiens dépassés au-delà de la tolérance : nombre, pire cas, par criticité | C | Plans, compteurs | Std | Maintenance | V1 |
| FL-05 | Anomalies ouvertes et âge | Signalements par gravité avec ancienneté | C | Signalements | Std | Maintenance | V1 |
| FL-06 | Durée d'un ordre de travail | Médiane et 90e percentile de clôture − ouverture, par type ; attente de pièces à part | C | Ordres | Std | Maintenance | V1 |
| FL-07 | Taux de réparation répétée | Correctifs sur le même actif et système sous 30 jours ÷ correctifs | C | Ordres avec code système | Std | Maintenance | V1 |
| FL-08 | Coût par actif | Somme des dépenses enregistrées pour l'actif, dans une seule devise ; les dépenses communes ne sont jamais réparties. Version 1 : la main-d'œuvre interne n'y est pas ; l'ajouter demande une version 2 | C | Dépenses saisies ou importées | Std | Actifs | V1 |
| FL-09 | Coût par unité d'usage | Dépenses de l'actif après le premier compteur et jusqu'au dernier ÷ km (ou heures, ARB-12) entre les deux. Sans deux compteurs : données insuffisantes | C | Dépenses, compteur | Std | Actifs | V1 |
| FL-10 | Consommation de carburant | Litres ÷ distance × 100 entre deux pleins complets | C | Achats avec plein complet, compteur | Std | Actifs | V1 si carburant importé |
| FL-11 | Coût des pneus par km | Achats et rechapages répartis à la pose ÷ km | C | Poses, compteur | Std | Actifs | V1 si pneus importés |
| FL-12 | Part planifiée du travail | Heures planifiées ÷ heures totales | C | Ordres avec heures | Pro | Maintenance | V1 |
| FL-13 | Charge d'atelier en semaines | Heures estimées des ordres ouverts ÷ capacité hebdomadaire | C + G | Ordres, capacité | Pro | Maintenance | V1 |
| FL-14 | Temps moyen de réparation | Somme (remise en service − premier passage à « En cours ») ÷ réparations, hors attente de pièces (ARB-41) | C | Horodatages | Pro | Maintenance | V1 |
| FL-15 | Temps moyen entre pannes | Km ou heures d'usage ÷ pannes correctives, par classe | C | Ordres, compteur | Pro | Maintenance | V1 |
| FL-16 | Taux de service des pièces | Lignes servies du stock à la première demande ÷ lignes demandées | C | Mouvements | Pro | Stocks | V2 |
| FL-17 | Couverture des pièces critiques | Quantité présente ÷ usage quotidien moyen sur 90 jours | C | Mouvements | Pro | Stocks | V2 |
| FL-18 | Exposition à la rupture | Pièces des travaux prévus à 14 jours au-delà du présent et de l'entrant | C | Planning, stock, commandes | Pro | Stocks | V2 |
| FL-19 | Besoin de pièces à 30 jours | Préventif prévu × pièces par actif + taux correctif passé | E | FL-18, historique | Pro | Stocks | V2 |
| FL-20 | Coût d'immobilisation | Jours non planifiés × coût journalier fixé par la finance | E (taux G) | FL-02, taux | Pro | Maintenance ; taux : Contrôle de gestion | V1 si taux fourni |
| FL-21 | Réparation sur remplacement | Coût de réparation sur 12 mois ÷ valeur de remplacement saisie | C (valeur G) | Ordres, valeur | Pro | Actifs | V1 si valeur fournie |
| FL-22 | Signal de risque historique | Pannes répétées, faible temps entre pannes ou coût croissant face à la classe | E | Historique | Pro | Maintenance | V1 si historique suffisant |
| FL-23 | Dépassement de seuil technique | Actifs avec mesure ou code défaut au-delà d'une limite | C | Flux N3 actif | Max | Maintenance | H2 |
| FL-24 | Part d'alertes suivies d'une action | Alertes closes « action faite » ÷ alertes closes, par règle, sur 90 jours ; à lire avec la précision vérifiée (§14.12) | C | Issues des alertes | Pro | Maintenance | V1 |

## B.2 Stocks et opérations, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| OP-01 | Articles à risque de rupture | Articles dont la couverture prévue est inférieure au délai fournisseur | E | Stock, usage, délais | Std | Stocks | V2 |
| OP-02 | Valeur du stock excédentaire | Quantité au-delà de la couverture maximale × coût unitaire | C | Stock, usage | Std | Stocks | V2 |
| OP-03 | Exactitude des comptages | Articles comptés égaux au stock théorique ÷ articles comptés | C | Comptages | Pro | Stocks | V2 |
| OP-04 | Ponctualité fournisseur | Livraisons à la date promise ÷ livraisons | C | Commandes, réceptions | Pro | Stocks | V2 |
| OP-05 | Écart de prix fournisseur | (prix facturé − prix convenu) × quantité | C | Factures, tarifs | Pro | Stocks | V2 |
| OP-06 | Écarts d'indicateurs | KPI d'exploitation hors de leur plage à la date de revue | C | Carte des KPI | Std | Opérations | V2 |
| OP-07 | Charge sur capacité | Heures demandées ÷ heures disponibles, par équipe et semaine | C + G | File, présence minimale | Pro | Opérations | V2 |
| OP-08 | Qualifications à échéance | Qualifications expirant sous 60 jours face aux rôles planifiés | C | Registre | Pro | Opérations | V2 |
| OP-09 | Dérive de projet | Coût à terminaison face au budget et écart de délai face à la référence approuvée | E | Référence, avancement, réel | Max | Opérations | V2 |

## B.3 Comptabilité, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| BK-01 | Dossiers prêts à clôturer | Dossiers à liste complète ÷ dossiers actifs | C | Listes de clôture | Std | Comptabilité | V3 |
| BK-02 | Écritures déséquilibrées (T1) | Écritures où débit ≠ crédit, par période et journal | C | Journal | Std | Comptabilité | V3 |
| BK-03 | Doublons candidats (T2) | Même fenêtre de date, montant, compte et tiers ; trous de numérotation | C | Journal | Std | Comptabilité | V3 |
| BK-04 | Exceptions de date et de période (T3) | Écritures hors période, en jour non ouvré ou après clôture | C | Journal, calendrier | Std | Comptabilité | V3 |
| BK-05 | Plausibilité des comptes (T4) | Comptes utilisés avec des tiers ou processus inhabituels | C (mapping G) | Journal, mapping SCF | Pro | Comptabilité | V3 |
| BK-06 | Rapprochement des auxiliaires (T5) | Total de l'auxiliaire − solde du compte collectif | C | Auxiliaires, balance | Pro | Comptabilité | V3 |
| BK-07 | Montants inhabituels (T8) | Montants ronds, à moins de 5 % sous une limite, ou au-delà de 3 écarts types | C | Journal, limites | Pro | Comptabilité | V3 |
| BK-08 | Couverture du mapping SCF | Comptes utilisés et mappés ÷ comptes utilisés | C | Balance, mapping | Std | Comptabilité | V3 |
| BK-09 | Obligations accomplies | Obligations faites avec preuve à l'échéance ÷ obligations dues | C | Calendrier fiscal | Std | Fiscalité ; lecture en Comptabilité | V4 |
| BK-10 | Écart de rapprochement | Différence absolue entre deux sources et nombre de lignes non rapprochées | C | Deux exports ou plus | Max | Comptabilité | V3 |
| BK-11 | Délai de clôture | Jours entre réception des données et liste complète | C | Listes de clôture | Pro | Comptabilité | V3 |

## B.4 Contrôle de gestion, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| CT-01 | Écart au budget | Réel − budget d'origine, en DA et en % | C | Budget, réel | Std | Contrôle de gestion | V1B |
| CT-02 | Écart d'activité | Budget à l'activité réelle − budget d'origine | C | Budget, activité | Std | Contrôle de gestion | V1B |
| CT-03 | Écart de prix | (prix réel − prix standard) × quantité réelle | C | Factures, standards | Std | Contrôle de gestion | V1B |
| CT-04 | Écart d'usage | (quantité réelle − quantité standard à l'activité réelle) × prix standard | C | Consommation, standards | Std | Contrôle de gestion | V1B |
| CT-05 | Part contrôlable | Écart attribué à des causes contrôlables ÷ écart total | C (classes G) | Écarts, classement | Std | Contrôle de gestion | V1B |
| CT-06 | Écart inexpliqué | Écart sans explication acceptée ÷ écart total au-delà du seuil | C | Explications | Std | Contrôle de gestion | V1B |
| CT-07 | Délai d'explication | Explications reçues sous 3 jours ouvrés ÷ demandées | C | Explications | Pro | Contrôle de gestion | V3 |
| CT-08 | Coût par mission, trajet ou contrat | (coûts observés + répartis) ÷ unités, part répartie affichée | C + G | Coûts, clés | Pro | Contrôle de gestion | V3 |
| CT-09 | Marge par contrat | (revenu − coût observé − coût réparti) ÷ revenu | C + G | Factures, CT-08 | Pro | Contrôle de gestion | V3 |
| CT-10 | Fuite de revenu | Somme (tarif − prix facturé) × quantité sous le tarif au-delà de la tolérance | C | Factures, tarifs | Pro | Contrôle de gestion | V3 |
| CT-11 | Exactitude et biais de prévision | Erreur absolue ÷ réel par ligne ; erreur signée moyenne ÷ réel | C | Prévisions, réel | Pro | Contrôle de gestion | V3 |
| CT-12 | Perspective annuelle face au budget | Réel à date + prévision du reste − budget | E | Prévision, réel | Pro | Contrôle de gestion | V3 |
| CT-13 | Délai du rapport mensuel | Date d'émission − fin de période, en jours ouvrés | C | Journal des rapports | Std | Contrôle de gestion | V1B |
| CT-14 | Taux de réponse des responsables | Commentaires reçus ÷ demandés | C | Explications | Pro | Contrôle de gestion | V3 |
| CT-15 | Écart de scénario | Résultat du scénario − référence, avec l'hypothèse modifiée | E | Scénarios | Max | Contrôle de gestion | V3 |

## B.5 Fiscalité, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| TX-01 | Obligations à 14 jours | Nombre par statut | C | Calendrier fiscal | Std | Fiscalité | V4 |
| TX-02 | Dépôts à l'heure | Dépôts avec reçu à l'échéance ÷ obligations dues, sur 12 mois glissants | C | Calendrier, reçus | Std | Fiscalité | V4 |
| TX-03 | Obligations en retard | Nombre, jours de retard et pénalité selon la formule de la règle | C + E | Calendrier, règles | Std | Fiscalité | V4 |
| TX-04 | Préparation du dépôt | Éléments réunis ÷ éléments requis | C | Liste de préparation | Std | Fiscalité | V4 |
| TX-05 | Règles par état | Publiées, en revue, non confirmées, retirées | C | Registre | Std | Fiscalité | V4 |
| TX-06 | Clients touchés par un changement | Clients au profil concerné ÷ clients | C | Applicabilité, profils | Std | Fiscalité | V4 |
| TX-07 | Charge des réviseurs | Obligations et revues à 14 jours par réviseur | C | Calendrier, file | Pro | Fiscalité | V4 |
| TX-08 | Réussite des tests de calcul | Tests réussis ÷ exécutés, par version de règle | C | Suite de tests | Pro | Fiscalité | V4 |
| TX-09 | Rapprochement de la base de TVA | TVA du journal − base préparée pour la déclaration | C | Journal, dossier | Pro | Fiscalité | V4 |

## B.6 Audit, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| AU-01 | Avancement de mission | Procédures faites ÷ prévues, pondérées par les heures | C | Programme | Std | Audit | V3 |
| AU-02 | Heures face au budget | Heures passées ÷ heures prévues | C | Temps | Std | Audit | V3 |
| AU-03 | Seuils de signification | Seuil global, seuil de travail et seuil négligeable, avec base et approbateur | G | Jugement de l'auditeur | Std | Audit | V3 |
| AU-04 | Couverture des risques | Risques importants reliés à une procédure ÷ risques importants | C | Risques, programme | Std | Audit | V3 |
| AU-05 | Complétude des preuves | Preuves reçues et reliées ÷ demandées | C | Demandes | Std | Audit | V3 |
| AU-06 | Exceptions de test | Nombre et valeur par test T1 à T8 | C | Tests | Std | Audit | V3 |
| AU-07 | Anomalies face aux seuils | Identifiées, corrigées, non corrigées ; part des seuils | C | Registre | Pro | Audit | V3 |
| AU-08 | Couverture de l'échantillon | Taille et part de la valeur couverte | C | Échantillonnage | Pro | Audit | V3 |
| AU-09 | Constats par gravité et âge | Constats ouverts avec ancienneté | C | Registre | Std | Audit | V3 |
| AU-10 | Clôture à l'heure | Constats clos à la date convenue ÷ dus | C | Suivi | Pro | Audit | V3 |
| AU-11 | Points de revue ouverts | Notes non levées | C | Notes | Pro | Audit | V3 |
| AU-12 | Écart opérations et comptabilité (T6) | Ordres, carburant et mouvements clos dans la période face aux écritures | C | Modules, journal | Max | Audit | V3 |

## B.7 Indicateurs PROPOSÉS

| ID | Indicateur | Formule | Propriétaire | Lot |
|---|---|---|---|---|
| AM-01 | Complétude du registre | Actifs actifs aux champs requis remplis ÷ actifs actifs | Actifs | V1 |
| AM-02 | Taux d'utilisation | Heures ou km productifs affectés ÷ capacité disponible ; une seule base, nommée | Actifs | V1 si activité connue |
| AM-03 | Jours d'inactivité | Jours disponibles sans affectation ni usage | Actifs | V1 |
| AM-04 | Documents à jour | Actifs aux documents requis valides ÷ actifs qui les exigent | Actifs | V1 |
| AM-05 | Fraîcheur de l'état | Actifs à état mis à jour dans la fenêtre ÷ actifs actifs | Actifs | V1 |
| MT-01 | Réparation réussie du premier coup | 100 % − FL-07, sans calcul propre (ARB-47) | Maintenance | V1 |
| MT-02 | Délai du diagnostic au démarrage | Démarrage − fin du diagnostic ; médiane et 90e percentile | Maintenance | V1 |
| MT-03 | Échec de vérification | Ordres renvoyés en cours ÷ ordres soumis à vérification | Maintenance | V1 |
| MT-04 | Stabilité des plans | Changements d'intervalle ÷ plans actifs | Maintenance | V1 |
| MT-05 | Écart de coût de réparation | Coût réel − estimation ou standard approuvé | Maintenance | V1 |
| INV-01 | Rotation des stocks | Coût des sorties ÷ stock moyen en valeur | Stocks | V2 |
| INV-02 | Jours de stock | Stock moyen ÷ consommation quotidienne moyenne | Stocks | V2 |
| INV-03 | Valeur du stock dormant | Stock sans mouvement depuis la durée fixée | Stocks | V2 |
| INV-04 | Réservations servies | Réservations servies à date et en quantité ÷ dues | Stocks | V2 |
| INV-05 | Écart de délai fournisseur | Réception − date promise ; médiane, 90e percentile, biais | Stocks | V2 |
| INV-06 | Taux d'ajustement | Ajustements approuvés en valeur absolue ÷ base de stock ou de mouvement | Stocks | V2 |
| OPS-10 | Service à l'heure et complet | Missions dans la fenêtre et en quantité ÷ missions dues | Opérations | V2 |
| OPS-11 | Respect du plan | Missions exécutées selon le plan approuvé ÷ réparties | Opérations | V2 |
| OPS-12 | Utilisation productive | Heures ou km productifs ÷ disponibles | Opérations | V2 |
| OPS-13 | Part de trajet à vide | Km à vide ÷ km totaux, si la distance est fiable | Opérations | V2 |
| OPS-14 | Coût par tonne-km ou mission | Coûts directs observés, part répartie à côté ÷ unité d'activité | Opérations ; calcul : CT-08 | V2 |
| OPS-15 | Retards expliqués | Missions en retard au motif revu et prouvé ÷ missions en retard | Opérations | V2 |
| AC-01 | Fraîcheur des imports | Temps depuis le dernier import accepté face à la cadence prévue | Comptabilité | V3 |
| AC-02 | Ancienneté des exceptions | Exceptions ouvertes par âge et gravité ; délai médian | Comptabilité | V3 |
| AC-03 | Reprises de clôture | Dossiers rouverts ou corrigés après revue ÷ dossiers revus | Comptabilité | V3 |
| AC-04 | Couverture source vers journal | Pièces d'exploitation rapprochées ÷ pièces éligibles | Comptabilité | V3 |
| TX-10 | Fraîcheur des règles | Règles actives revues dans l'intervalle ÷ règles actives | Fiscalité | V4 |
| TX-11 | Revues d'applicabilité faites | Correspondances traitées ÷ à traiter | Fiscalité | V4 |
| TX-12 | Dépôts à preuve complète | Dépôts avec toutes les preuves ÷ dépôts | Fiscalité | V4 |
| CT-16 | Prévisions à jour | Prévisions rafraîchies dans le cycle ÷ dues | Contrôle de gestion | V3 |
| CT-17 | Marge d'enveloppe | Enveloppe approuvée − (engagé + consommé) (ARB-46) | Contrôle de gestion | V3 |
| CT-18 | Efficacité des actions | Actions à effet atteint à la revue ÷ actions à revoir | Contrôle de gestion | V3 |
| CT-19 | Erreur pondérée de prévision | Somme des erreurs absolues ÷ somme du réel | Contrôle de gestion | V3 |
| CT-20 | Biais de prévision | Erreur signée moyenne ÷ réel moyen ; convention de signe fixée | Contrôle de gestion | V3 |
| AU-13 | Constats répétés | Constats récurrents sur le même contrôle ou la même cause ÷ constats émis | Audit | V3 |
| AU-14 | Corrections validées | Actions retestées et réussies ÷ soumises | Audit | V3 |
| AU-15 | Traçabilité des preuves | Conclusions reliées à instantané, preuve et revue ÷ tests faits | Audit | V3 |

## B.8 Qualité des données, décision et signaux externes, source

| ID | Indicateur | Formule | Nature | Source des données | Offre | Propriétaire | Lot |
|---|---|---|---|---|---|---|---|
| DQ-01 | Fraîcheur des données | Âge du dernier relevé ou import réussi face à la limite de la source | C | Toutes les sources | Std | Service qualité des données | V1 |
| DQ-02 | Acceptation des imports | Lignes acceptées ÷ lignes reçues ; exclues et rejetées à part | C | Centre d'import | Std | Service qualité des données | V1 |
| DQ-03 | Plausibilité du compteur | Relevés inchangés, en baisse ou en saut excessif selon la classe | C | Compteurs, carburant | Std | Actifs | V1 |
| DQ-04 | Couverture des sources | Sources ou champs requis présents ÷ requis | C | Registre des sources | Std | Service qualité des données | V1 |
| DQ-05 | Fiabilité de la preuve | Haute, moyenne ou basse selon niveau, âge et accord des sources (§7.5) | C | Niveau, âge, concordance | Std | Service qualité des données | V1 |
| DC-01 | Délai de décision | Date d'approbation − date d'ouverture, par type | C | Dossiers de décision | Std | Moteur de décision | V1 |
| DC-02 | Décisions ouvertes par âge | Dossiers ouverts par âge et propriétaire ; actions en retard | C | Dossiers de décision | Std | Moteur de décision | V1 |
| DC-03 | Revues de résultat faites | Décisions revues ÷ décisions à revoir | C | Dossiers de décision | Pro | Moteur de décision | V1 |
| DC-04 | Marqueurs de qualité | Part des dossiers avec alternatives, fiabilité indiquée et abstention envisagée | C | Dossiers de décision | Pro | Moteur de décision | H2 |
| DC-05 | Effet attendu et obtenu | Résultat obtenu − effet attendu saisi à l'approbation | C (attendu G) | Revue de résultat | Pro | Moteur de décision | H2 ; écart de coût d'un dossier en H1 (§13.7) |
| DC-06 | Suites du brief | Sujets du brief traités ÷ sujets du brief | C | Briefs, actions | Max | Moteur de décision | Futur |
| SG-01 | Exposition d'une catégorie suivie | Quantité × prix courant × part exposée au marché | E | Dépenses, contrats, prix | Std | Signaux externes | Futur |
| SG-02 | Mouvement de prix | (prix courant − prix de référence) ÷ prix de référence | C | Sources primaires de prix | Std | Signaux externes | Futur |
| SG-03 | Note de la source | A officielle ou primaire, B secondaire reconnue, C unique ou non vérifiée | C | Registre des sources | Std | Signaux externes | Futur |
| SG-04 | Effet d'un événement sur le budget | Variation de prix × exposition, part prouvée et part supposée | E | Événement, SG-01 | Pro | Signaux externes | Futur |
| SG-05 | Partage prix et usage | Effet prix et effet consommation, d'après CT-03 et CT-04 | C | Factures, quantités, activité | Pro | Signaux externes | Futur |
| SG-06 | Couverture de la liste suivie | Dépense des catégories suivies ÷ dépense concernée | C | Journal par catégorie | Pro | Signaux externes | Futur |

DC-03 est classé « Pro » par la source mais livré en V1 : la boucle de décision n'apprend rien sans revue de résultat. DC-04 mesure la tenue du processus, pas la justesse de la décision.

## B.9 Chemins de descente par domaine

| Domaine | Chemin |
|---|---|
| Actifs | Entité → dépôt → classe → actif → chronologie des états → affectation, relevé, document, mission ou ordre → ligne source, photo, auteur |
| Maintenance | Gravité → atelier → actif et classe → système → état de l'ordre → durées (file, pièces, travail, vérification) → constats, temps, pièces, répétitions |
| Stocks | Site → catégorie → article ou lot → type de mouvement → réservation ou sortie → commande et fournisseur → promis et reçu → facture |
| Opérations | Client et contrat → dépôt → mission → étape → ressources → prévu et réel → motif et preuve → confirmation |
| Comptabilité | Dossier → période → journal → compte, tiers, centre → test → exception → ligne source → mapping → décision |
| Fiscalité | Profil → obligation → version de règle → applicabilité → liste → dossier et tests → approbation → reçu et paiement |
| Contrôle de gestion | Entité → centre de coût → ligne → activité → lignes du réel → standard → pont → résidu → explication → action → résultat |
| Audit | Mission → risque → contrôle → procédure → instantané → échantillon → exception → preuve → constat → action → nouveau test |

Chaque chemin se termine par la ligne ou le fichier d'origine, avec la date de coupure et la liste des exclusions.

## B.10 Ajout de l'édition 8

| ID | Indicateur | Formule | Nature | Source des données | Propriétaire | Lot |
|---|---|---|---|---|---|---|
| DP-01 | Dépenses renseignées | Somme des dépenses enregistrées, dans une seule devise ; se lit aussi sur un lieu ou un contrat, sans équipement | C | Dépenses saisies ou importées | Contrôle de gestion | H1 |

Une dépense non saisie n'est pas une dépense nulle : sans dépense, aucun chiffre.

---

# Annexe C — Événements métier

Enveloppe au §8.1. Les noms sont conservés de la source. Une correction publie un nouvel événement ; elle n'en modifie jamais un ancien.

| Module | Événements publiés | Lot |
|---|---|---|
| Actifs | `AssetCreated`, `AssetImported`, `AssetIdentityChanged`, `AssetAssigned`, `AssetTransferred`, `AssetDocumentAdded`, `AssetDocumentExpiring`, `AssetLifecycleChanged`, `AssetStateProjectionUpdated`, `MeterReadingRecorded`, `AssetDisposed` | V1 |
| Maintenance | `DefectReported`, `InspectionCompleted`, `MaintenanceDue`, `WorkOrderProposed`, `WorkOrderApproved`, `PartsReservationRequested`, `PartsShortageRaised`, `WorkStarted`, `WorkPaused`, `WorkSubmittedForVerification`, `WorkOrderClosed`, `WorkOrderCancelled`, `VehicleReleased`, `RepeatFailureDetected`, `TechnicalHoldRaised` | V1 |
| Stocks | `StockMovementPosted`, `ReservationCreated`, `ReservationReleased`, `StockShortageRaised`, `RequisitionCreated`, `PurchaseOrderApproved`, `PurchaseOrderIssued`, `SupplierDeliveryAtRisk`, `GoodsReceiptPosted`, `ReceiptDiscrepancyRaised`, `CycleCountCompleted`, `StockAdjustmentApproved`, `SupplierPerformanceUpdated` | V2 |
| Opérations | `MissionCreated`, `MissionPlanned`, `ResourceReserved`, `MissionDispatched`, `MissionStarted`, `MilestoneRecorded`, `MissionDelayed`, `MissionCompleted`, `MissionCancelled`, `ServiceConfirmed`, `ActivityDriverPublished`, `OperationalDeviationRaised`, `CapacityReviewRequested` | V2 |
| Comptabilité | `ImportBatchReceived`, `ImportBatchValidated`, `JournalSnapshotPublished`, `MappingProposed`, `MappingApproved`, `JournalTestRunCompleted`, `AccountingExceptionRaised`, `ReconciliationCompleted`, `CloseChecklistUpdated`, `PeriodCloseReady`, `FinancialSnapshotFrozen` | V3 |
| Fiscalité | `FiscalSourceCaptured`, `RuleDrafted`, `RuleReviewed`, `RuleReleased`, `RuleRetired`, `ApplicabilityAssessmentCreated`, `FiscalObligationCreated`, `ObligationReadinessChanged`, `FilingApproved`, `FilingReceiptAttached`, `PaymentEvidenceAttached`, `RuleChangeImpactRaised`, `CalculatorTestFailed` | V4 |
| Contrôle de gestion | `ActualsPublished`, `KPIRecalculated`, `VarianceRaised`, `ExplanationRequested`, `ExplanationSubmitted`, `ExplanationChallenged`, `ExplanationAccepted`, `ForecastVersionCreated`, `PackageApproved`, `ResourceEnvelopeChanged`, `ScenarioCompared`, `ActionOutcomeReviewed` | V1B, V3 |
| Audit | `AuditEngagementApproved`, `AuditSnapshotFrozen`, `ProcedureStarted`, `TestExecuted`, `EvidenceRequested`, `EvidenceReceived`, `EvidenceReviewed`, `ExceptionDispositioned`, `FindingIssued`, `ManagementResponseSubmitted`, `RemediationActionAgreed`, `RemediationEvidenceSubmitted`, `RetestCompleted`, `ReviewPointCleared`, `AuditSignOffRecorded` | V3 |

**Précisions.**

- `VehicleReleased` garde son nom pour la traçabilité mais concerne tout actif. Proposition : le nommer `AssetReleased` avant le premier code.
- `ActualsPublished` est listé par la source au Contrôle de gestion, alors que la Comptabilité possède le réel. Proposition : la Comptabilité publie le réel approuvé, le Contrôle de gestion publie `KPIRecalculated`.
- Les événements de règle (`Rule…`) sont publiés par le registre réglementaire partagé (ARB-09).
- Événements partagés à ajouter au socle : `AlertRaised`, `AlertClosed`, `DecisionCaseOpened`, `DecisionApproved`, `ActionValidated`, `OutcomeRecorded`. Les deux derniers et l'approbation viennent du handoff ou de la boucle ; les autres sont PROPOSÉS.
- Événements ajoutés par la construction, PROPOSÉS et à accepter par Redha : `DefectTriaged`, `DefectRejected`, `DowntimeStarted`, `DowntimeEnded`. Les fiches de contrats et les indicateurs n'en publient aucun.

**Équivalence avec les noms du handoff (ARB-29)**

| Handoff | Nom retenu |
|---|---|
| `AssetRegistered` | `AssetCreated`, `AssetImported` |
| `AssetAssignmentChanged` | `AssetAssigned`, `AssetTransferred` |
| `AssetMeterReadingRecorded` | `MeterReadingRecorded` |
| `AssetStatusChanged` | `AssetStateProjectionUpdated` |
| `PartsReservationConfirmed` | `ReservationCreated` |
| `StockIssuePosted` | `StockMovementPosted`, type sortie |
| `FinancialActualsPublished` | `ActualsPublished` |
| `VarianceFlagRaised` | `VarianceRaised` |
| `FiscalRuleReleased` | `RuleReleased` |
| `FindingRaised` | `FindingIssued` |

---

# Annexe D — Machines à états

| Objet | États et chemin nominal | Autres issues | Garde principale |
|---|---|---|---|
| Actif, cycle de vie | Brouillon → Actif → Sorti | En transfert, retour à Actif | Aucun travail ni mission ouverts pour sortir |
| Anomalie | Signalée → Triée → Rattachée à un ordre → Résolue | Rejetée avec motif | Le conducteur ne baisse pas la gravité |
| Ordre de travail | Proposé → Approuvé → En attente de pièces → En cours → À vérifier → Clos | Annulé avec motif ; retour en cours si la vérification échoue | Temps, pièces ou « non requises », photo, constat, signature |
| Réservation de pièce | Demandée → Réservée → Sortie | Rupture, libérée, retournée | Réservation atomique |
| Achat | Demande → Approuvée → Commandée → Reçue partiellement → Reçue | Annulée, en litige | Seuil d'approbation |
| Comptage | Ouvert → Compté → Écart proposé → Approuvé | Recompter | Approbateur distinct |
| Mission | Brouillon → Planifiée → Ressources réservées → Répartie → En cours → Terminée | Retardée, annulée | Disponibilité, retenue, qualification, capacité, documents |
| Import comptable | Reçu → Validé → Mappé → Publié → Figé | Rejeté, remplacé par un nouveau lot | Original immuable |
| Clôture de période | Ouverte → En contrôle → Prête → Approuvée → Figée | Rouverte par événement lié | Exceptions traitées, double contrôle |
| Règle réglementaire | Chaîne de statuts du §14.5 | `SUSPENDED`, `SUPERSEDED` | Source, tests, réviseur distinct |
| Obligation fiscale | Non commencée → Collecte → Prête pour revue → Revue → Prête à déposer → Déposée → Payée → Archivée | Non applicable, avec décision | Reçu obligatoire pour « Déposée » |
| Explication d'écart | Demandée → Reçue → Acceptée | Contestée, laissée inconnue | Le réel ne change pas |
| Mission d'audit | Brouillon → Approuvée → Planifiée → Travaux → Revue → Rapport → Suivi → Close | — | Risques importants couverts avant planification ; aucun point ouvert à la signature |
| Constat | Brouillon → Revu → Émis → Réponse → Action convenue → Réalisée → Retestée → Clos | Risque résiduel accepté | Nouveau test indépendant |
| Dossier de décision | Ouvert → Instruit → Décidé → En action → À revoir → Clos | Abstention ou sans suite, avec motif | Les sept étapes du §14.13 ; droits de décision, date de revue |
| Alerte | Levée → Prise en charge → Close → Revue | Différée, escaladée | Issue obligatoire (§14.12) |
| Rapport | Produit → Relu → Approuvé → Diffusé → Archivé | Réédité en nouvelle version | Aucun nombre modifié à la relecture |
| Lot d'import | Déposé → Correspondance → Contrôlé → Publié | Corrigé, exclu par ligne, rejeté | Aucun contrôle rouge ouvert |
| Contrat ou chantier | Ouvert → Confirmé → Fermé | Confirmation annulée par tout changement ; réouverture | Confirmé par une personne qui n'a ni écrit ni importé la fiche |
| Dépense | Enregistrée | Annulée avec motif | Jamais modifiée |

Les états d'actif, d'anomalie, de réservation, d'achat, de comptage, d'import, de clôture, d'explication et de dossier de décision sont déduits des flux décrits par les sources. Ils sont **PROPOSÉS** et à confirmer avant le lot concerné. Contrat et Dépense viennent des missions 3.24 et 3.2. Les autres chemins viennent directement des sources.

---

# Annexe E — Matrice de tests par gate et par module

| ID | Gate | Domaine | Critère de validation |
|---|---:|---|---|
| E-01 | 0 | ERD | ERD, portées global/tenant et clés d'intégrité approuvés |
| E-02 | 0 | Vocabulaire | Glossaire normatif sans synonymes ambigus |
| E-03 | 0 | Dépendances | Whitelist avec licences, versions, CVE et procédure de remplacement |
| E-04 | 0 | Event log | ADR event log + projections approuvé et test de reconstruction |
| E-05 | 1 | IAM | Membership multi-tenant et scopes testés |
| E-06 | 1 | RLS | Matrice d'au moins 50 tests négatifs passe à chaque merge |
| E-07 | 1 | Jobs | Contexte `SET LOCAL` réinitialisé entre jobs et connexions poolées |
| E-08 | 1 | Import | 500+ lignes testées, erreurs par ligne et import idempotent |
| E-09 | 1 | Sécurité | Secrets, SCA, SAST et SBOM intégrés à CI |
| E-10 | 2 | Rule Engine | Cinq golden cases par règle active |
| E-11 | 2 | Rule Engine | Conflit donne `REVIEW_REQUIRED`, données manquantes donnent `INSUFFICIENT_DATA` |
| E-12 | 2 | Workflow | Transitions, timers, escalades, SoD et instances V1 après publication V2 |
| E-13 | 2 | Evidence | Hash et chaîne vérifiables ; correction non destructive |
| E-14 | 2 | Decision | Toute décision conserve inputs_hash et versions de calcul/règle/modèle |
| E-15 | 2 | Value | Pas de double compte, non mesurable distinct de zéro |
| E-16 | 3 | Twin | État observé/déclaré/estimé distinct et historique consultable |
| E-17 | 3 | Control Room | File, propriétaire, échéance, passation et escalade utilisables |
| E-18 | 3 | No telemetry | Parcours E2E complet sans Traccar/capteur |
| E-19 | 4 | Traccar | Doublons, désordre, device inconnu, tenant falsifié et reprise testés |
| E-20 | 4 | Reconciliation | Trous détectés et réparés par job API ; rapport d'écarts archivé |
| E-21 | 5 | Pack pays | Chaque règle active renvoie à une source officielle et revue juridique |
| E-22 | 5 | Time travel | Décisions historiques explicables avec versions anciennes |
| E-23 | 5 | Privacy | Registres, carnet, droits, rétention et incidents testés |
| E-24 | 6 | Models | M1–M6 exécutés individuellement en SHADOW avec métriques |
| E-25 | 6 | Calibration | Données réelles autorisées, séparation temporelle calibration/test et rapport d'erreur |
| E-26 | 6 | VHI | Absence de données = UNKNOWN, pas 100 ; criticité séparée |
| E-27 | 7 | Capacity | Benchmarks exécutés aux trois paliers et rapports conservés |
| E-28 | 7 | PRA | Restauration trimestrielle chronométrée et RPO/RTO mesurés |
| E-29 | 7 | Operations | Logs, métriques, traces, alertes et runbooks opérationnels |
| E-30 | 7 | Portabilité | Export complet autorisé, vérification d'intégrité et offboarding testés |

## E.1 Outils de test libres candidats

Vitest (MIT), fast-check (MIT), Playwright (Apache-2.0), Testcontainers (MIT), k6 (AGPL-3.0), Trivy (Apache-2.0), gitleaks (MIT), OWASP ZAP (Apache-2.0), CycloneDX tooling et cosign (Apache-2.0). Les versions et licences exactes sont revérifiées lors de leur ajout à la whitelist. Aucun cloud de test payant n'est requis.

## E.2 Tests propres aux modules

| ID | Lot | Module | Critère |
|---|---|---|---|
| M-01 | V1 | Actifs | Un doublon de châssis ou d'immatriculation est présenté, jamais fusionné en silence |
| M-02 | V1 | Actifs | Un transfert historise l'affectation sans changer le cycle de vie |
| M-03 | V1 | Actifs | La sortie est refusée si un ordre ou une mission est ouvert |
| M-04 | V1 | Actifs | Un document expiré se distingue d'un document absent |
| M-05 | V1 | Actifs | Une source périmée donne un état inconnu |
| M-06 | V1 | Maintenance | Une anomalie critique crée une revue ; le conducteur ne baisse pas la gravité |
| M-07 | V1 | Maintenance | La clôture est refusée si un élément obligatoire manque |
| M-08 | V1 | Maintenance | L'attente de pièces est exclue de FL-14 |
| M-09 | V1 | Maintenance | Une panne répétée sous 30 jours est liée à la précédente et reste distincte |
| M-10 | V1 | Maintenance | Le technicien ne signe pas sa propre remise en service |
| M-11 | V1 | Terrain | Double envoi, désordre et conflit hors ligne : ni perte ni doublon |
| M-12 | V1 | KPI | Chaque KPI livré se réconcilie avec ses lignes ; aucun faux zéro |
| M-13 | V1B | Contrôle de gestion | Le pont se réconcilie ou affiche un résidu |
| M-14 | V1B | Contrôle de gestion | Une explication ne change pas le réel ; un rejet reste visible |
| M-15 | V3 | Contrôle de gestion | La prévision n'écrase pas le budget ; une réaffectation hors délégation est escaladée |
| M-16 | V2 | Stocks | Deux ordres simultanés ne réservent pas la même unité |
| M-17 | V2 | Stocks | Une réception partielle laisse le reliquat ouvert |
| M-18 | V2 | Stocks | Un écart de comptage au-delà de la tolérance exige un autre approbateur |
| M-19 | V2 | Stocks | Un retard fournisseur montre les ordres et missions touchés |
| M-20 | V2 | Opérations | La répartition est bloquée si l'actif est indisponible ou porte une anomalie critique, sauf exception autorisée |
| M-21 | V2 | Opérations | L'annulation libère réservations et affectations |
| M-22 | V2 | Opérations | Un motif de retard n'est pas déduit du seul GPS |
| M-23 | V2 | Opérations | Le taux de service suit la fenêtre et la quantité du contrat |
| M-24 | V3 | Comptabilité | L'empreinte du fichier d'origine ne change pas |
| M-25 | V3 | Comptabilité | Un réimport crée un lot sans doubler le réel publié |
| M-26 | V3 | Comptabilité | Sous 95 % de mapping SCF, les tests dépendants sont refusés et expliqués |
| M-27 | V3 | Comptabilité | Le rapprochement montre les deux totaux et les lignes restantes |
| M-28 | V3 | Audit | Aucun test avant instantané et empreinte |
| M-29 | V3 | Audit | Une couverture des risques importants incomplète bloque la planification |
| M-30 | V3 | Audit | L'invité ne voit aucun papier de travail ni autre dossier |
| M-31 | V3 | Audit | Un constat ne se ferme pas sur déclaration du responsable |
| M-32 | V4 | Fiscalité | Une règle non confirmée ne crée pas d'échéance définitive |
| M-33 | V4 | Fiscalité | Publication : réviseur nommé, source, dates et 100 % des tests |
| M-34 | V4 | Fiscalité | « Déposée » est refusé sans reçu |
| M-35 | V4 | Fiscalité | Une règle remplacée conserve les calculs passés et ouvre une revue |

## E.3 Tests ajoutés par ce document

| ID | Gate | Critère |
|---|---|---|
| S-01 | G1 | Chaque table métier modifiable a un seul module propriétaire, contrôlé en CI |
| S-02 | G1 | Panne entre la table métier et l'outbox : jamais l'une sans l'autre |
| S-03 | G1 | Un lien invité expiré, révoqué ou réutilisé ne donne aucun accès |
| S-04 | G1 | La consultation d'une donnée personnelle est inscrite au carnet |
| S-05 | G2 | Une valeur estimée ne devient jamais calculée à travers une formule |
| S-06 | G2 | Une dérogation de séparation des tâches est enregistrée et visible |
| S-07 | G3 | Une projection supprimée puis reconstruite redonne le même état |
| S-08 | G5 | Aucun traitement réel ne s'active sans formalité ANPDP enregistrée |
| S-09 | G7 | Le parcours complet est réussi dans un navigateur par un compte neuf |
| S-10 | G2 | L'exemple du §16.7 donne 96 000, 36 300 et 33 000, total 165 300, sans résidu |
| S-11 | G2 | La même règle, sur le même objet et la même période, met à jour l'alerte ouverte au lieu d'en créer une seconde |
| S-12 | G2 | Une alerte ne se ferme pas sans issue ; les issues inconnues sortent du calcul de précision |
| S-13 | G2 | Une fiabilité basse ne laisse que « inspecter » ou « s'abstenir » |
| S-14 | G1 | Un lot avec un contrôle rouge ouvert n'est pas publiable |
| S-15 | G1 | Un relevé absent ne produit aucune échéance calculée sur zéro |
| S-16 | G3 | Le même indicateur a la même valeur à l'écran, dans le rapport et dans l'export |
| S-17 | G2 | Changer la matrice de droits ne modifie pas un dossier déjà ouvert |
| S-18 | G2 | Passer un actif de N1 à N2 ne modifie ni évaluation passée, ni KPI publié |
| S-19 | G2 | La sixième alerte critique reste dans la liste, ouvre le bandeau de tri et s'escalade à son échéance |
| S-20 | G2 | Un KPI OUVERT ou PROPOSÉ non approuvé n'est ni calculé ni affiché |
| S-21 | G4 | Flespi suit le mode réglé par l'administrateur SaaS : jamais lu en `DISABLED`, sans effet métier en `TEST_ONLY`, lu seulement après silence de Traccar en `TEST_AND_BACKUP` ; retour à Traccar sans doublon ; changement tracé |
| S-22 | G2 | Une saisie manuelle unique est basse sans corroboration et moyenne avec chacune des trois, jamais haute |
| S-23 | G1 | Débit du chaînage mesuré pour un tenant avec écritures concurrentes, sans trou ni doublon de séquence |
| S-24 | G2 | Un seuil par défaut non confirmé n'a aucun effet sur un client, hors exception de sécurité de l'annexe P |
| S-25 | G2 | Une règle ou un modèle ne donne jamais une confiance causale au-delà de « possible » |
| S-26 | G1 | Un nouveau tenant s'ouvre en français ; l'administrateur du tenant passe en arabe ou en anglais ; un autre rôle ne le peut pas ; une langue personnelle est conservée |
| S-27 | G1 | Aucune clé de traduction ne manque en français, arabe ou anglais ; la CI refuse la version dans le cas contraire |
| S-28 | G3 | Le même écran et le même rapport donnent les mêmes valeurs dans les trois langues ; la mise en page arabe est inversée |

---

# Annexe F — Registre des dépendances

Le registre tenu à jour, avec les versions exactes et les accords, est `docs/gate-0/05-dependances.md`.

## F.1 Candidats de référence

| Composant | Usage | Licence/source initiale | Décision |
|---|---|---|---|
| PostgreSQL | Base métier | PostgreSQL License | Candidat approuvé, version épinglée |
| PostGIS | Géospatial | GPLv2 / licences composants à examiner selon packaging | Candidat sous revue de compatibilité et obligations |
| Node.js | Runtime | MIT | Candidat approuvé, version LTS épinglée |
| Next.js | Frontend | MIT | Candidat approuvé après compatibilité |
| NestJS | API | MIT | Candidat approuvé |
| Valkey | Cache/queue backend | BSD-3-Clause | Candidat approuvé après test BullMQ |
| BullMQ | Jobs | MIT | Candidat approuvé, édition open source uniquement |
| Traccar | GPS/telemetry | Open source ; licence exacte de la version épinglée à archiver | Candidat approuvé après audit de licence |
| SeaweedFS | Stockage objet | Apache-2.0 | Édition OSS seulement ; fonctionnalités Enterprise exclues |
| MapLibre GL JS | Carte | BSD-3-Clause | Candidat approuvé |
| Valhalla | Distances et trajets | MIT ; contient GEOS, LGPL-2.1 | Accepté dans son principe ; licence à confirmer par Redha (O-41) |
| dbmate | Migrations | MIT | Approuvé (ADR-016) |
| Données OpenStreetMap | Fond de carte et routes | ODbL | Admises, avec attribution |
| OpenTelemetry | Traces | Apache-2.0 | Candidat approuvé |
| Prometheus | Métriques | Apache-2.0 | Candidat approuvé |
| Grafana OSS | Visualisation interne | AGPL-3.0 | Utilisation auto-hébergée après revue des obligations ; aucun service Cloud |
| Camunda / moteur workflow commercial | Workflow | Licences commerciales / offres payantes | Rejeté comme dépendance obligatoire |
| API cartes/géocodage payante | Cartographie | Facturation d'usage | Rejetée |
| LLM externe à facturation d'usage | IA | Service payant | Rejeté |
| Edition Enterprise d'un composant | Fonction critique | Offre commerciale | Rejetée si une fonction essentielle en dépend |

## F.2 Procédure d'approbation

Aucune ligne du tableau ne dispense du contrôle de licence de la version effectivement épinglée. Le registre de dépendances contient URL source, commit/tag, licence, hash, SBOM, fonction utilisée, fonctionnalités exclues, CVE et approbateur. Une mise à jour majeure nécessite une nouvelle revue.

---

# Annexe G — Fiche obligatoire de modèle ou d'algorithme

Chaque modèle M1–M6 et chaque futur modèle doit avoir les rubriques suivantes :

1. Identifiant, nom, version, statut et propriétaire ;
2. objectif métier et décision éclairée ;
3. catégories d'actifs, organes et variantes compatibles ;
4. formule ou logique algorithmique explicable ;
5. variables d'entrée, unités, sources et qualité minimale ;
6. paramètres, origine, bornes et licence des données utilisées ;
7. hypothèses, domaine de validité et limites ;
8. comportement quand une donnée est absente, retardée ou contradictoire ;
9. méthode de calibration et jeux de validation ;
10. métriques d'erreur, faux positifs, faux négatifs et incertitude ;
11. seuils et justification ;
12. état `SHADOW`, conditions d'activation, monitoring et rollback ;
13. événements et preuves générés ;
14. version de calcul, version du modèle et empreinte ;
15. approbateur métier et validation indépendante ;
16. historique des changements.

---

# Annexe H — Règles candidates CAE v0

Six règles sans GPS existent dans l'ancien dépôt. Elles sont reprises ici comme **règles candidates**, à réécrire dans le nouveau registre. Leur code n'est pas repris d'office (O-02). Leurs seuils sont des paramètres du pack sectoriel, marqués HYPOTHÈSE jusqu'à validation par le pilote (O-20).

| Règle | Question | Entrées | Conclusion | Classe | KPI liés |
|---|---|---|---|---|---|
| **CAE-01** | Un entretien est-il dû ? | Plan, compteurs km et heures, calendrier | Échéance = premier seuil atteint ; à venir, dû ou en retard | P0 | FL-03, FL-04 |
| **CAE-02** | Cet actif coûte-t-il anormalement cher ? | Coûts saisis, actifs du même type, période | Coût au-delà d'un multiple de la médiane du groupe | P2 | FL-08, FL-22 |
| **CAE-03** | La même panne revient-elle ? | Correctifs avec système renseigné | Nombre de réparations atteint sur le même système dans la fenêtre | P2 | FL-07 |
| **CAE-04** | L'actif est-il bloqué trop longtemps ? | Ordres ouverts, état de l'actif | Durée dépassée, ou actif en panne sans ordre de travail | P0 | FL-02, FL-06 |
| **CAE-05** | Un document expire-t-il ? | Documents et dates | Expiré ou proche de l'expiration | P0 | AM-04 |
| **CAE-06** | Le compteur est-il plausible ? | Relevés successifs | Relevé incohérent mis en quarantaine et à corriger | Qualité | AM-05, FL-09 |

**Comportements à conserver ou à corriger**

- Effectif insuffisant ou médiane nulle : aucune conclusion pour CAE-02, jamais un coût « normal » par défaut.
- Chaque résultat affiche observation, conclusion, seuil utilisé, fiabilité et raison d'une fiabilité réduite (coûts ou systèmes non saisis).
- L'écart à la médiane de CAE-02 est un écart observé. L'ancien code le range dans un champ de valeur attendue ; il ne doit pas être présenté comme un gain.
- Un ordre préparé à l'avance ne déclenche pas CAE-04.
- Un relevé en quarantaine n'alimente ni CAE-01 ni un coût par unité d'usage.

Chaque règle possède les cinq cas de référence du §33.2 avant activation.

## H.1 Neuf règles croisées du premier lot

Acceptées par le porteur le 22/12/2026 (ARB-71). Gravités et délais : HYPOTHÈSE, à confirmer par Akram (O-42). Aucun seuil n'est fourni : marges, délais et montants viennent du client. Le détail est dans `docs/gate-0/08-regles-du-moteur.md`.

| N° | Règle | Faits rapprochés | Forme |
|---|---|---|---|
| 1 | À l'arrêt, mais utilisé | Immobilisation ouverte ; compteur qui avance ou plein enregistré | Alerte |
| 2 | Utilisé avec un document expiré | Date du document ; relevé ou plein postérieur | Alerte |
| 3 | Roule sans plein enregistré | Compteur qui avance ; aucun plein | Alerte |
| 4 | Réparation sans ordre de travail | Dépense d'atelier ou de pièces ; aucun ordre proche | Alerte |
| 5 | Dossier sans décideur possible | Dossier à décider ; aucun compte habilité, autre que celui qui l'a préparé | Alerte |
| 6 | Un seul arrêt au lieu de deux | Actif à l'atelier ; autre entretien bientôt dû | Suggestion |
| 7 | Dépense peut-être saisie deux fois | Même fournisseur, même montant, dates proches | Contrôle à l'import et à la saisie |
| 8 | Dépense sur un actif sorti du parc | Actif sorti ; dépense postérieure | Contrôle à l'import et à la saisie |
| 9 | Prix au litre anormal | Montant et litres ; prix réglé par le client | Contrôle à l'import et à la saisie |

**Pas deux alertes pour un même fait.** Sept règles de l'annexe J sont fondues dans les règles CAE, fusion à confirmer par Akram (O-42) : P0-PM-01 et P0-PM-02 dans CAE-01, P2-REP-01 dans CAE-03, P0-DOC-01 à P0-DOC-03 dans CAE-05, DQ-ODO-02 dans CAE-06.

Une règle signale un fait à vérifier, jamais une faute. Sont écartés pour toujours : note ou classement de conducteurs, score de fraude, accusation automatique.

---

# Annexe I — Traçabilité des sources

## I.1 Référentiel Greenfield V1.1

| V1.1 | Ce document | Traitement |
|---|---|---|
| 1. Objet, autorité | 1 | Fusionné |
| 2. Vision, horizons | 3 | Fusionné, modules ajoutés |
| 3. Principes, politique sans logiciel payant | 4 | Fusionné avec les conventions du document 00 |
| 4. Architecture | 5 | Repris ; §5.6 et §5.7 ajoutés |
| 5. Modèle universel | 6 | Repris ; entité liée par relation (ARB-19) |
| 6. Données et événements | 8 | Repris ; source de vérité précisée (ARB-04) |
| 7. Import et qualité | 9 | Repris ; hors ligne ajouté |
| 8. Télématique | 10 | Repris ; constats ajoutés |
| 9. Jumeau | 11 | Repris ; projection unique |
| 10. Salles de contrôle | 12 | Repris |
| 11. Règles | 14 | Repris ; classes P0 à P3 et droits de décision ajoutés |
| 12. Workflows | 15 | Repris ; contrôles de transition ajoutés |
| 13. Boucle | 13 | Repris ; déclinée par domaine |
| 14. Modèles M1 à M6 et VHI | 17 | Repris |
| 15. Coûts et valeur | 16 et 26 | Réécrit ; sigle MCE abandonné |
| 16. Réglementation | 29 | Repris ; §29.4 réécrit, §29.9 ajouté |
| 17. Sécurité | 30 | Repris et précisé |
| 18. Expérience | 31 | Repris ; rôles, menu et marque ajoutés |
| 19. Architecture technique | 32 | Repris ; modules et versions ajoutés |
| 20. Tests | 33 | Repris et complété |
| 21. Capacité | 34 | Repris |
| 22. Exploitation | 35 | Repris ; comptes et messagerie ajoutés |
| 23. Entrée et sortie | 36 | Repris |
| 24. Rétention et quotas | 37 | Repris ; offres ajoutées |
| 25. Feuille de route | 38 | Réécrit avec les lots métier et le pilote |
| 26. Risques et ADR | 39 | Repris et complété |
| 27. Glossaire | 41 | Repris et complété |
| 28. Références | 42 | Repris |
| 29. Validation | 43 | Réécrit |
| Annexe A, ERD | Annexe A | Reprise et complétée |
| Annexe B, tests | Annexe E | Reprise, identifiants `B-xx` devenus `E-xx` |
| Annexe C, dépendances | Annexe F | Reprise |
| Annexe D, fiche modèle | Annexe G | Reprise |

## I.2 Instructions développeur NextTransit v1

| Document | Ce document |
|---|---|
| README, ordre de construction | 2 (ARB-02), 38 |
| 00 Instructions maîtres | 4, 5, 6, 7, 8, 13, 16, 18, 19, 31, 33, 38, 40 |
| 01 Actifs | 20, annexes B, C, D, E |
| 02 Maintenance | 21, annexes B, C, D, E |
| 03 Stocks | 22, annexes B, C, D, E |
| 04 Opérations | 23, annexes B, C, D, E |
| 05 Comptabilité | 24, annexes B, C, D, E |
| 06 Fiscalité | 14.8, 25, annexes B, C, D, E |
| 07 Contrôle de gestion | 16, 26, annexes B, C, D, E |
| 08 Audit | 27, annexes B, C, D, E |

## I.3 Trois documents NextTransit ajoutés en édition 2

| Document | Contenu repris | Ce document |
|---|---|---|
| Platform Experience Specification v3.0 | 14 règles de plateforme | 4.1, 7, 14, 31 |
|  | Niveaux T0 à T3, fiabilité, import | 7.4, 7.5, 9.8 à 9.10 |
|  | Alertes, décisions, rapports | 14.11 à 14.13, 16.8, annexes J et K |
|  | Écrans, rôles, sièges, formats | 31.7 à 31.9, annexe L |
|  | Indicateurs DQ, DC et SG ; seuils par défaut | Annexe B |
|  | Modules, tests T1 à T8, étapes d'audit, veille fiscale | 21 à 28 |
|  | 21 abonnements | 37.6, en synthèse |
|  | 30 règles candidates | Annexe M, sans montant |
| Building Architecture v1.0 | Huit boucles, maturité, 13 automatisations, 12 exceptions | 13.4, 13.6, 15.8, 15.9 |
|  | Enveloppe d'événement, précision vérifiée | 8.1, 14.12 |
|  | Données minimales du pilote, validations locales | 38.6, 40 |
| Development Handoff v1.0 | Recouvrements, contrats entre modules, conventions d'API | 5.7, 19.1 |
|  | Plus petit produit testable, mesures, exigences et épopées | 38.6, annexe N |
|  | Noms d'événements | Annexe C |

**Décisions ouvertes des sources et leur place ici**

| Source | Ce document |
|---|---|
| F-01, F-02, F-08, F-09, F-11, F-21, F-22 (offres) | O-14, O-27 |
| F-03, F-04, D-01 et D-19 (pilote, chiffres réels) | O-01, O-24 |
| F-05 (tests partagés) | ARB-33 |
| F-06 (contrôle allégé) | O-33 |
| F-07 (calendrier fiscal), D-04 et D-15 | ARB-10 |
| F-10 (personnel et capacité) | Chapitre 23, client partenaire seulement |
| F-12 (limites d'inspection) | ARB-34 |
| F-13 (WhatsApp, SMS) | O-26 |
| F-14, D-10 (rôles) | O-07 |
| F-15, D-11, D-18 (hébergement, loi 18-07) | O-04, chapitre 29 |
| F-16, D-13 (audit) | O-28 |
| F-17, F-18, F-19, D-14 (fiscalité) | O-19, O-29 |
| F-20, D-12 (SCF) | O-18 |
| F-23 (consolidation) | O-31 |
| F-24 (données fictives) | Principe 21 |
| D-02, D-03, D-06 (actif, état, remise en service) | O-03, O-08, §11.6 |
| D-04 du handoff, D-05, D-08 (relevés, hors ligne) | O-09, O-25 |
| D-17 de l'architecture (IA) | O-30 |
| D-16 de l'architecture (modèles de fichiers) | §9.8, §9.9 |
| D-07 et D-17 du handoff (pièces et stocks) | §19.1, chapitre 22 |
| D-08 et D-09 du handoff, D-12 de l'architecture (coûts) | O-11, chapitre 26, lot V1B |
| D-20 de l'architecture (SIGHT) | Chapitre 28 |

Les codes D existent dans deux documents avec des sens différents. Le sujet entre parenthèses fait foi.

## I.4 Ce qui ne vient d'aucune source consolidée

| Élément | Origine |
|---|---|
| Décisions du §1.6, marque, menu, CAE | Décisions antérieures du porteur |
| Place de Flespi (ARB-52) | Décision du porteur du 19/12/2026, édition 4 |
| Langues (ARB-16, §31.3) | Décision du porteur du 19/12/2026, édition 5 ; détails d'affichage de la Platform Experience Specification v3.0 |
| Statuts du §1.4, ARB-38 à ARB-51 et ARB-53 à ARB-58, annexe P | Critique du document transmise par le porteur le 19/12/2026, édition 3 |
| SD-02, SD-03, SD-04, SD-05 | Valeurs de départ proposées ici ; la péremption de 90 jours et le débit de 50 viennent de la même critique |
| Constats Traccar du §10.8 et règles de l'annexe H | Essais et code de l'ancien dépôt |
| Tableau du §29.4, hors éléments repris de la V1.1 | Lecture des textes [J1] et [J2], 19/12/2026 |
| Versions du §32.8 | Pages officielles, 19/12/2026 |
| Comptes, messagerie, abonnement (§35.6, §37.5) | Manques constatés à la consolidation |
| Séparation des tâches (§30.9), tests S-01 à S-28, ADR-016 à ADR-024 | Propositions de ce document, appuyées sur les sources |
| Marqueurs PROPOSÉ du §11.6 et de l'annexe C, rattachement des KPI DC et DQ aux lots | Propositions de ce document |
| ARB-59 à ARB-77, §3.4, §3.5, §5.8, §9.11, §13.7, §17.10, §19.5, §32.9, §33.14, §38.8, §40.5 | Décisions du porteur et missions livrées du 20 au 23/12/2026, édition 8 |

---

# Annexe J — Catalogue des 77 règles d'alerte

**Lecture.** Les 77 règles viennent de la Platform Experience Specification v3.0. Gravités, délais et seuils sont des réglages par défaut (HYPOTHÈSE), configurables par client ; ce ne sont pas des exigences légales. Les délais sont en heures ou jours ouvrés. « Offre » est le premier niveau qui contient la règle dans la source. « Lot » est le rattachement retenu ici. La colonne « Données requises » est impérative : sans elles, la règle affiche « en attente de données », jamais « conforme ».

Le cycle de vie d'une alerte figure au §14.12. Les règles candidates CAE v0 de l'annexe H restent la sélection de départ ; ce catalogue est la réserve dans laquelle le client pilote choisit la suite.

## J.1 Actifs, Maintenance, Stocks et missions : 24 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| P0-PM-01 | Entretien préventif bientôt dû (10 % de l'intervalle ou 7 jours) | Moyenne | Chef d'atelier | 5 j | Std | Plan, compteur ou heures | V1 |
| P0-PM-02 | Entretien préventif dépassé au-delà de la tolérance | Haute | Responsable de parc | 2 j | Std | Plan, compteur ou heures | V1 |
| P0-INS-02 | Constat d'inspection hors limite : usure des freins | Critique | Chef d'atelier | 4 h | Std | Mesure saisie par un technicien | V1 |
| P0-INS-03 | Constat d'inspection hors limite : pression ou profondeur de pneu | Critique | Chef d'atelier | 4 h | Std | Mesure d'inspection | V1 |
| P0-DEF-01 | Anomalie critique signalée sur un véhicule en service | Critique | Chef d'atelier | 4 h | Std | Contrôle conducteur ou signalement | V1 |
| P0-DOC-01 | Assurance à renouveler sous 30 jours | Moyenne | Administration | 5 j | Std | Registre des documents | V1 |
| P0-DOC-02 | Contrôle technique à faire sous 30 jours | Moyenne | Administration | 5 j | Std | Registre des documents | V1 |
| P0-DOC-03 | Autre document de véhicule ou de conducteur proche de l'expiration, type et intervalle fixés par le client | Moyenne | Administration | 5 j | Std | Registre des documents | V1 |
| P0-FUL-01 | Consommation supérieure de 20 % à la référence du véhicule sur 90 jours | Haute | Responsable de parc | 2 j | Std | Fichier carburant avec plein complet, compteur | V1 |
| P0-FUL-02 | Achat supérieur au réservoir, ou deux pleins trop rapprochés | Moyenne | Responsable de parc | 5 j | Pro | Fichier de carte carburant | V1 |
| P0-CNF-01 | Départ prévu sous 3 jours avec un ordre ouvert ou un entretien dépassé | Haute | Responsable de parc | 2 j | Pro | Planning de livraison ou export TMS | V2 |
| P0-STK-01 | Pièce d'un travail planifié indisponible avant la date prévue | Haute | Responsable pièces | 2 j | Pro | Stock, planning, délais | V2 |
| P0-STK-02 | Pièce critique sous le seuil de couverture | Moyenne | Responsable pièces | 5 j | Pro | Mouvements de stock | V2 |
| P0-WO-01 | Ordre ouvert depuis plus de deux fois la durée médiane de son type | Moyenne | Chef d'atelier | 5 j | Std | Ordres de travail | V1 |
| P0-WO-02 | Ordre clos sans preuve requise (photo, pièces, heures) | Moyenne | Chef d'atelier | 5 j | Std | Ordres, liste de clôture | V1 |
| DQ-ODO-01 | Compteur inchangé depuis 7 jours alors que du carburant est enregistré | Moyenne | Responsable de parc | 5 j | Std | Relevés, fichier carburant | V1 |
| DQ-ODO-02 | Compteur en baisse ou en saut supérieur au maximum quotidien de la classe | Moyenne | Responsable de parc | 5 j | Std | Relevés | V1 |
| DQ-SRC-01 | Source muette au-delà de sa limite de fraîcheur | Moyenne | Propriétaire de la source | 5 j | Std | Registre des sources | V1 |
| P2-REP-01 | Risque historique : même système réparé de nouveau sous 30 jours, ou durée entre pannes courte pour la classe | Moyenne | Chef d'atelier | 5 j | Pro | Historique des ordres avec code système | V1 |
| P2-COS-01 | Risque historique : réparations supérieures à 50 % de la valeur de remplacement en 12 mois | Moyenne | Responsable de parc | 5 j | Pro | Ordres, valeur de remplacement | V1 |
| P1-ENG-04 | Condition : température de liquide au-dessus de la limite pendant une durée fixée | Critique | Chef d'atelier | 4 h | Max | Source N3 sur ce véhicule | H2 |
| P1-TYR-01 | Condition : pression de pneu sous la limite sur un véhicule connecté | Critique | Chef d'atelier | 4 h | Max | Source N3 sur ce véhicule | H2 |
| P1-BAT-02 | Condition : tension de batterie en baisse vers la marge de démarrage | Haute | Chef d'atelier | 2 j | Max | Source N3 sur ce véhicule | H2 |
| P1-FLT-05 | Condition : codes défaut correspondant à une liste configurée | Haute | Chef d'atelier | 2 j | Max | Source N3 sur ce véhicule | H2 |

## J.2 Contrôle de gestion : 10 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| CT-VAR-01 | Une ligne de coût dépasse son seuil face au budget d'origine | Haute | Responsable de budget | 3 j | Std | Budget, réel | V1B |
| CT-VAR-02 | Écart sans explication à 3 jours ouvrés de la clôture | Moyenne | Contrôleur | 2 j | Std | Circuit d'explication | V1B |
| CT-DRV-01 | Écart d'usage sur carburant, pneus ou pièces au-dessus du seuil | Haute | Responsable de parc | 3 j | Std | Consommation, activité | V1B |
| CT-PRC-01 | Écart de prix d'un fournisseur au-dessus de sa tolérance | Moyenne | Achats | 5 j | Pro | Factures d'achat, tarif | V3 |
| CT-MRG-01 | Marge d'un contrat sous le plancher pendant deux périodes | Haute | Direction financière ou commerciale | 5 j | Pro | Factures, répartition des coûts | V3 |
| CT-LKG-01 | Prix facturé inférieur au tarif du contrat au-delà de la tolérance | Moyenne | Administration des ventes | 5 j | Pro | Factures, tarifs | V3 |
| CT-ALC-01 | Part répartie d'un coût de contrat supérieure à 40 % | Information | Contrôleur | — | Pro | Clés de répartition | V3 |
| CT-FCT-01 | Biais de prévision supérieur à 5 % dans le même sens pendant trois mois | Moyenne | Propriétaire de la prévision | 5 j | Pro | Versions de prévision | V3 |
| CT-OUT-01 | Atterrissage annuel hors budget au-delà de la marge fixée | Haute | Direction financière | 5 j | Pro | Prévision | V3 |
| CT-CLS-01 | Clôture plus tardive que la date cible | Moyenne | Contrôleur | — | Std | Journal des rapports | V1B |

## J.3 Comptabilité : 9 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| BK-T1-01 | Écritures déséquilibrées dans un import (T1) | Haute | Comptable | 2 j | Std | Export du journal | V3 |
| BK-T2-01 | Doublons candidats ou trous de numérotation (T2) | Moyenne | Comptable | 5 j | Std | Export du journal | V3 |
| BK-T3-01 | Écritures hors période, en jour non ouvré ou après clôture (T3) | Moyenne | Comptable | 5 j | Std | Export du journal, calendrier | V3 |
| BK-T4-01 | Compte utilisé avec un tiers ou un processus inhabituel (T4) | Moyenne | Comptable | 5 j | Pro | Journal, mapping | V3 |
| BK-T5-01 | Auxiliaire différent du compte collectif (T5) | Haute | Comptable | 2 j | Pro | Auxiliaires, balance | V3 |
| BK-T8-01 | Montants ronds, juste sous une limite, ou atypiques (T8) | Information | Comptable | — | Pro | Journal, limites d'approbation | V3 |
| BK-MAP-01 | Couverture du mapping SCF inférieure à 95 % | Moyenne | Comptable | 5 j | Std | Balance | V3 |
| BK-OBL-01 | Obligation non commencée à 10 jours de l'échéance | Haute | Responsable du client | 2 j | Std | Calendrier des obligations | V4 |
| BK-REC-01 | Écart de rapprochement au-dessus de la tolérance | Haute | Comptable | 2 j | Max | Deux exports ou plus | V3 |

`BK-OBL-01` garde son code, mais elle lit le calendrier de la Fiscalité (ARB-10). Elle n'existe donc qu'avec le lot V4.

## J.4 Audit et risques : 9 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| AU-PLN-01 | Planification non signable : un risque important n'a pas de procédure | Haute | Responsable de mission | 2 j | Std | Registre des risques, programme | V3 |
| AU-HRS-01 | Heures au-delà de 110 % du budget, mission achevée à moins de 80 % | Moyenne | Responsable de mission | 3 j | Std | Temps passés | V3 |
| AU-EVD-01 | Preuve demandée en retard chez l'audité | Moyenne | Auditeur | 3 j | Std | Demandes de preuve | V3 |
| AU-TST-01 | Exceptions de test sans suite après 5 jours | Moyenne | Auditeur | 5 j | Std | Tests du journal | V3 |
| AU-MIS-01 | Anomalies non corrigées au-dessus du seuil de planification | Haute | Responsable d'audit | 2 j | Pro | Registre des anomalies | V3 |
| AU-REV-01 | Points de revue ouverts à la date de signature prévue | Moyenne | Responsable de mission | 2 j | Pro | Notes de revue | V3 |
| AU-SOD-01 | Même personne qui crée et approuve, ou rôles incompatibles (T7) | Haute | Auditeur | 3 j | Pro | Journaux de droits et d'approbation | V3 |
| AU-FUP-01 | Action corrective au-delà de sa date convenue | Haute | Responsable de l'audit interne | 3 j | Pro | Registre de suivi | V3 |
| AU-T6-01 | Écart entre opérations et comptabilité au-delà de 2 % ou du plancher (T6) | Haute | Auditeur | 3 j | Max | Données de parc et journal du même client | V3 |

## J.5 Fiscalité : 8 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| TX-DUE-01 | Obligation due dans 10 jours et préparation sous 50 % | Haute | Responsable du client | 2 j | Std | Calendrier, liste de contrôle | V4 |
| TX-DUE-02 | Obligation en retard | Critique | Associé ou responsable comptable | 1 j | Std | Calendrier | V4 |
| TX-CHG-01 | Une règle modifiée et publiée correspond au profil d'un client | Moyenne | Réviseur fiscal | 5 j | Std | Registre, profil client | V4 |
| TX-RUL-01 | Règle non confirmée ou au-delà de sa date de revue | Moyenne | Réviseur fiscal | 5 j | Std | Registre | V4 |
| TX-DAT-01 | Donnée manquante pour une déclaration préparée | Haute | Responsable du client | 2 j | Std | Liste de contrôle | V4 |
| TX-OVR-01 | Report de délai en vigueur pour une règle | Information | Réviseur fiscal | — | Std | Registre | V4 |
| TX-LOD-01 | Un réviseur porte plus de 40 % de la charge des 14 prochains jours | Moyenne | Responsable comptable | 3 j | Pro | Calendrier, file de revue | V4 |
| TX-CAL-01 | Un test de calculateur échoue après un changement de version | Haute | Réviseur fiscal | 1 j | Pro | Tests de règles | V4 |

Aucune de ces alertes ne se déclenche sur une règle non publiée.

## J.6 Opérations et Stocks avancés : 8 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| OP-STK-01 | Rupture projetée avant le prochain réapprovisionnement | Haute | Magasinier | 2 j | Std | Stock, usage, délai | V2 |
| OP-EXC-01 | Stock au-dessus de la couverture maximale | Information | Magasinier | — | Std | Stock | V2 |
| OP-CNT-01 | Exactitude du comptage inférieure à 95 % sur une zone | Moyenne | Magasinier | 5 j | Pro | Comptages | V2 |
| OP-SUP-01 | Ponctualité d'un fournisseur inférieure à 85 % sur 90 jours | Moyenne | Achats | 5 j | Pro | Commandes, réceptions | V2 |
| OP-KPI-01 | Indicateur d'exploitation hors de sa plage à la date de revue | Moyenne | Propriétaire du KPI | 5 j | Std | Carte des KPI | V2 |
| OP-CAP-01 | Demande supérieure de plus de 10 % aux heures disponibles pendant deux semaines | Haute | Responsable des opérations | 3 j | Pro | File de travail, plannings | V2 |
| OP-QAL-01 | Qualification requise expirant sous 60 jours | Moyenne | RH ou responsable de site | 5 j | Pro | Registre des qualifications | V2 |
| OP-PRJ-01 | Coût à terminaison d'un projet au-dessus de la marge fixée | Haute | Responsable du projet | 3 j | Max | Référence, avancement, réel | Futur |

## J.7 Signaux externes : 5 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| SG-PRC-01 | Prix suivi sorti de sa plage | Moyenne | Contrôleur | 5 j | Std | Sources de prix, carte d'exposition | Futur |
| SG-EVT-01 | Événement vérifié touchant une catégorie suivie | Moyenne | Direction financière ou contrôleur | 5 j | Std | Sources d'événements | Futur |
| SG-SRC-01 | Signal de note C ou à source unique | Information | Relecteur | — | Std | Registre des sources | Futur |
| SG-IMP-01 | Effet estimé supérieur à la part fixée de la ligne de budget | Haute | Direction financière | 3 j | Pro | SG-04 | Futur |
| SG-COV-01 | Liste suivie couvrant moins de 80 % de la dépense concernée | Information | Contrôleur | — | Pro | Journal par catégorie | Futur |

## J.8 Décision : 4 règles

| Règle | Ce qu'elle dit | Gravité | Propriétaire | Délai | Offre | Données requises | Lot |
|---|---|---|---|---|---|---|---|
| DC-OPN-01 | Décision ouverte au-delà du délai de la matrice de droits | Moyenne | Approbateur | 2 j | Std | Dossiers de décision | V1 |
| DC-ACT-01 | Action approuvée en retard | Moyenne | Responsable de l'action | 3 j | Std | Dossiers de décision | V1 |
| DC-OUT-01 | Revue de résultat en retard | Moyenne | Responsable de la décision | 5 j | Pro | Dossiers de décision | V1 |
| DC-BRF-01 | Sujet du brief sans propriétaire après 5 jours | Information | Sponsor | — | Max | Brief de décision | Futur |

---

# Annexe K — Catalogue des 43 rapports

**Lecture.** Cycle de vie au §16.8. Les nombres d'un rapport sont ceux des écrans. « Validation » indique la personne qui relit ou approuve avant l'envoi. Les heures et jours d'envoi sont des réglages par défaut.

| ID | Rapport | Cadence | Destinataires | Contenu | Offre | Validation | Lot |
|---|---|---|---|---|---|---|---|
| RP-FL-01 | Feuille hebdomadaire d'atelier | Début de semaine | Chef d'atelier, responsable de parc | Travaux dus et en retard, véhicules à libérer, pièces de la semaine, anomalies en attente | Std | Aucune | V1 |
| RP-FL-02 | Rapport mensuel de maintenance | 3e jour ouvré | Direction, responsable de parc | Disponibilité, immobilisation, préventif, réparations répétées, coûts, anomalies par âge | Std | Responsable de parc | V1 |
| RP-FL-03 | Fiche de coût par véhicule | Mois ou demande | Responsable de parc, comptabilité | Coût par véhicule, par km et par composant ; part observée et répartie | Std | Aucune | V1 |
| RP-FL-04 | Exposition des pièces | Semaine | Responsable pièces, achats | Ruptures possibles à 14 jours, suggestions d'achat, délais, intervalle de demande | Pro | Responsable pièces | V2 |
| RP-FL-05 | Revue de performance des alertes | Trimestre | Responsable de parc, contrôleur | Alertes levées, confirmées et fausses par règle, délai d'action, règles à revoir | Pro | Responsable de parc et chef d'atelier | V1 |
| RP-FL-06 | Dossier « réparer ou remplacer » | Demande | Direction, finance | Options, coût complet, hypothèses, sensibilité, approbation | Pro | Selon droits de décision | H2 ; version simple en H1 (§13.7) |
| RP-FL-07 | Plan de suivi par classe de véhicules | Trimestre | Responsable de parc, finance | Niveau N0 à N3 par classe, coût, couverture, véhicules à équiper d'abord | Max | Responsable de parc | H2 |
| RP-CT-01 | Dossier mensuel de gestion | 5e jour ouvré | Direction, finance, responsables de dépôt (leur partie) | Mois en une page, écarts et propriétaires, décisions et résultats, alertes, qualité des données | Std | Contrôleur, puis direction | V1B |
| RP-CT-02 | Écarts et explications | Clôture + 3 jours ouvrés | Finance, responsables de budget | Pont activité, prix et usage ; contrôlabilité ; état des explications | Std | Contrôleur | V1B |
| RP-CT-03 | Résumé du responsable de budget | Semaine | Responsables de budget | Ses lignes, ses écarts, ses explications et actions | Pro | Aucune | V3 |
| RP-CT-04 | Revue de marge par contrat | 6e jour ouvré | Direction, finance, commercial | Marge, clés et part répartie, écarts de facturation | Pro | Contrôleur | V3 |
| RP-CT-05 | Prévision et atterrissage | Mois | Finance, direction | Versions, précision et biais, intervalle, hypothèses | Pro | Propriétaire de la prévision et contrôleur | V3 |
| RP-CT-06 | Note de scénario | Demande | Finance, direction | Base, variables, sensibilité, hypothèses modifiées | Max | Direction financière | V3 |
| RP-BK-01 | Feuille de clôture client | Client et mois | Comptable, client | Liste de clôture, résultats des tests, questions, obligations à venir | Std | Responsable comptable | V3 |
| RP-BK-02 | Rapport de tests du journal | Import | Comptable, responsable | T1 à T3, puis T4, T5 et T8, exceptions et suites | Std | Comptable | V3 |
| RP-BK-03 | Note de préparation des données | Nettoyage | Comptable, client | Dictionnaire, transformations, exceptions, limites | Std | Comptable | V3 |
| RP-BK-04 | État des obligations | Semaine | Associé, responsable comptable | À venir, en retard, préparation, charge | Std | Aucune | V4 |
| RP-BK-05 | Rapport de rapprochement | Demande | Comptable, finance du client | Sources, règles, lignes rapprochées ou non, écarts | Max | Comptable | V3 |
| RP-AU-01 | Mémo de planification | Mission | Responsable d'audit, équipe | Compréhension, risques, seuil et base, programme | Std | Responsable d'audit | V3 |
| RP-AU-02 | Papier de travail des tests du journal | Exécution | Auditeur, responsable | Paramètres, population, exceptions, suites | Std | Préparateur puis relecteur | V3 |
| RP-AU-03 | Dossier de preuves | Coupure et clôture | Responsable, réviseur qualité | Instantané, index des preuves, complétude | Std | Responsable d'audit | V3 |
| RP-AU-04 | Synthèse des anomalies | Mission | Responsable d'audit | Relevées, corrigées, non corrigées, face au seuil | Pro | Responsable d'audit | V3 |
| RP-AU-05 | Rapport de constats | Mission | Responsable, sponsor audité | Condition, critère, cause, effet, recommandation, gravité, réponse | Std | Responsable d'audit | V3 |
| RP-AU-06 | État du suivi | Mois | Audit interne, sponsor audité | Actions, propriétaires, dates, validation | Pro | Responsable de l'audit interne | V3 |
| RP-AU-07 | Dossier d'appui au rapport | Mission | Responsable d'audit | Matière pour rédiger son rapport ; la plateforme n'émet aucune opinion | Std | Responsable d'audit | V3 |
| RP-AU-08 | Dossier de revue qualité | Mission | Réviseur qualité | Zones de jugement, points ouverts, index des preuves | Max | Réviseur qualité | V3 |
| RP-TX-01 | Note de changement fiscal | Publication et mois | Associé, comptables, clients via le cabinet | Changement, source, date d'effet, concernés ; information, pas conseil | Std | Réviseur fiscal nommé | V4 |
| RP-TX-02 | Fiche de règle | Publication | Réviseurs, auditeurs | Version, période d'effet, sources, confiance, tests | Std | Réviseur fiscal nommé | V4 |
| RP-TX-03 | Note d'impact | Demande | Client, associé | Applicabilité, processus touchés, calcul illustratif, actions | Pro | Réviseur fiscal nommé | V4 |
| RP-TX-04 | Feuille de calcul | Usage | Comptable | Entrées, version de règle, détail, état des tests | Pro | Comptable ; validateur nommé | V4 |
| RP-TX-05 | Registre changement et action | Mois | Responsable conformité, auditeur | Changement, impact, propriétaire, échéance, preuve, clôture | Max | Responsable conformité | V4 |
| RP-SG-01 | Note de choc de prix | Semaine ou mois | Finance, contrôleur | Prix suivis, mouvements, exposition, seuil de revue | Std | Relecteur | Futur |
| RP-SG-02 | Note sectorielle | Mois | Direction, finance | Signaux sourcés, implications présentées comme hypothèses | Std | Relecteur | Futur |
| RP-SG-03 | Note d'impact d'événement | Événement | Finance | Événement, exposition, part prouvée et supposée | Pro | Contrôleur | Futur |
| RP-SG-04 | Pont énergie et ressources | Mois | Contrôleur, opérations | Effet prix, effet consommation, actions de revue | Pro | Contrôleur | Futur |
| RP-OP-01 | Revue des opérations | Mois | Opérations, finance | Carte des KPI, écarts, hypothèses de goulot, actions | Std | Direction des opérations | V2 |
| RP-OP-02 | Ruptures et excédents | Semaine | Magasinier, achats | Liste des risques, réapprovisionnement à revoir, hypothèses | Std | Magasinier | V2 |
| RP-OP-03 | Fiche fournisseur | Trimestre | Achats, finance | Ponctualité, écart de prix, dérive des délais | Pro | Achats | V2 |
| RP-OP-04 | Vue de capacité | Semaine | Responsable des opérations ou de site | Heures demandées et disponibles par équipe, expirations en nombre | Pro | Responsable de site | V2 |
| RP-OP-05 | Note de dérive de projet | Mois | Responsable de projet, finance | Référence et réel, coût à terminaison, dépendances | Max | Responsable de projet | Futur |
| RP-DC-01 | Registre des décisions | Mois | Sponsor, direction | Décisions, propriétaires, échéances, approbations, preuves, état | Std | Sponsor | V1 |
| RP-DC-02 | Brief mensuel de décision | Mois | Sponsor, direction, finance | Quelques décisions à traiter : preuves, options, impact, suivi | Pro | Sponsor | Futur |
| RP-DC-03 | Mémo de décision | Demande | Responsable de la décision | Contraintes, options, économie, incertitudes, suivi | Pro | Responsable de la décision | Futur |

Le pilote n'a besoin que de RP-FL-01, RP-FL-02 et RP-FL-03, et du diagnostic de flotte à 60 jours (§38.6). RP-CT-01 et RP-CT-02 s'ajoutent si le lot V1B est ouvert.

---

# Annexe L — Index des 112 écrans

**Lecture.** Un code par écran, conservé de la source. Le menu visible suit le chapitre 31 : un code n'est pas une entrée de menu. « Offre » est le premier niveau qui contient l'écran. Le lot suit celui du module, sauf mention contraire.

## L.1 Parc, maintenance et pièces (19), lot V1 sauf mention

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-FL-01 | Accueil du parc | Responsable de parc, direction | Std |
| S-FL-02 | Liste des véhicules | Responsable de parc, chef d'atelier | Std |
| S-FL-03 | Fiche véhicule | Responsable de parc, chef d'atelier, conducteur (le sien) | Std |
| S-FL-04 | Plans préventifs | Responsable de parc, chef d'atelier | Std |
| S-FL-05 | Ordres de travail, tableau et liste | Chef d'atelier, technicien | Std |
| S-FL-06 | Fiche de travail | Technicien, chef d'atelier | Std |
| S-FL-07 | Anomalies reçues | Chef d'atelier | Std |
| S-FL-08 | Carburant et pneus | Responsable de parc | Std |
| S-FL-09 | Documents et échéances | Administration | Std |
| S-FL-10 | Centre d'alertes | Responsable de parc, chef d'atelier | Std |
| S-FL-11 | Pièces et stock (V2) | Magasinier, chef d'atelier | Pro |
| S-FL-12 | Suggestions d'achat (V2) | Magasinier, achats, approbateur | Pro |
| S-FL-13 | Dossiers de décision | Responsable de parc, chef d'atelier, finance | Pro |
| S-FL-14 | Réparer ou remplacer (H2 ; version simple en H1, §13.7) | Responsable de parc, finance | Pro |
| S-FL-15 | Disponibilité et capacité (V2) | Responsable de parc, opérations | Pro |
| S-FL-16 | Revue de la qualité des données | Responsable de parc, comptabilité | Pro |
| S-FL-17 | Plan de suivi (H2) | Responsable de parc, finance | Max |
| S-FL-18 | Règles de condition (H2) | Chef d'atelier, administrateur | Max |
| S-FL-19 | Application terrain | Conducteur, technicien, magasinier | Std |

S-FL-13 et S-FL-16 sont classés « Pro » par la source. Une version minimale est livrée dès V1, car la boucle de décision et la qualité des données font partie du socle.

## L.2 Contrôle de gestion (14), lots V1B et V3

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-CT-01 | Accueil de gestion | Contrôleur, finance | Std |
| S-CT-02 | Budget et réel, pont d'écart | Contrôleur, responsables de budget, finance | Std |
| S-CT-03 | Budgets et versions | Contrôleur, finance | Std |
| S-CT-04 | Standards et inducteurs | Contrôleur, responsable de parc | Std |
| S-CT-05 | Explications à fournir | Responsables de budget | Std |
| S-CT-06 | Calendrier de clôture | Contrôleur | Std |
| S-CT-07 | Coût par véhicule, mission, trajet ou contrat | Contrôleur, responsable de parc | Std |
| S-CT-08 | Marge par contrat et coût de service | Contrôleur, finance, commercial | Pro |
| S-CT-09 | Clés de répartition | Contrôleur, finance | Pro |
| S-CT-10 | Prévision glissante | Contrôleur, propriétaire de la prévision | Pro |
| S-CT-11 | Espace de décision du contrôleur | Contrôleur, finance | Pro |
| S-CT-12 | Scénarios | Finance, contrôleur | Max |
| S-CT-13 | Revue de la demande prévue | Contrôleur, commercial | Max |
| S-CT-14 | Centre de rapports | Contrôleur, direction | Std |

## L.3 Comptabilité (14), lot V3

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-BK-01 | Accueil comptable | Comptable, responsable comptable | Std |
| S-BK-02 | Clients | Comptable, associé | Std |
| S-BK-03 | Feuille de clôture | Comptable, responsable comptable | Std |
| S-BK-04 | Import du journal et préparation | Comptable | Std |
| S-BK-05 | Tests du journal | Comptable | Std |
| S-BK-06 | Mapping SCF | Comptable, responsable comptable | Std |
| S-BK-07 | Calendrier des obligations, en lecture | Associé, comptable, réviseur fiscal | Std |
| S-BK-08 | Préparation des dépôts, en lecture | Comptable, invité client | Std |
| S-BK-09 | Page invité du client | Contact client | Std |
| S-BK-10 | Priorités du portefeuille | Associé, responsable comptable | Pro |
| S-BK-11 | Rapprochement des auxiliaires | Comptable | Pro |
| S-BK-12 | File des exceptions | Comptable, responsable comptable | Pro |
| S-BK-13 | Espace de rapprochement | Comptable, finance du client | Max |
| S-BK-14 | Centre de rapports | Comptable, associé | Std |

## L.4 Audit et risques (20), lot V3

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-AU-01 | Accueil d'audit | Responsable d'audit, équipe | Std |
| S-AU-02 | Espace de mission | Équipe | Std |
| S-AU-03 | Acceptation | Responsable d'audit | Std |
| S-AU-04 | Planification et risques | Responsable d'audit, équipe | Std |
| S-AU-05 | Procédures et papiers de travail | Auditeurs, responsable | Std |
| S-AU-06 | Tests du journal | Auditeur | Std |
| S-AU-07 | Échantillonnage | Auditeur, responsable | Pro |
| S-AU-08 | Demandes de preuve | Auditeur, audité invité | Std |
| S-AU-09 | Dossier de preuves | Responsable d'audit, réviseur qualité | Std |
| S-AU-10 | Registre des anomalies | Auditeur, responsable d'audit | Pro |
| S-AU-11 | Registre des constats | Auditeur, responsable d'audit | Std |
| S-AU-12 | Notes de revue et signature | Responsable de mission, responsable d'audit | Pro |
| S-AU-13 | Dossier d'appui au rapport | Responsable d'audit | Std |
| S-AU-14 | Registre de suivi | Audit interne, sponsor audité | Pro |
| S-AU-15 | Registre des contrôles et exceptions | Audit interne, conformité | Pro |
| S-AU-16 | Salle de contrôle conformité | Conformité | Pro |
| S-AU-17 | Opérations et comptabilité (T6) | Auditeur | Max |
| S-AU-18 | Revue qualité | Réviseur qualité | Max |
| S-AU-19 | Du changement à l'action | Conformité, auditeur | Max |
| S-AU-20 | Suivi des décisions et actions | Responsable d'audit, audit interne | Max |

## L.5 Fiscalité (14), lot V4

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-TX-01 | Accueil fiscal | Associé, réviseur fiscal, responsable comptable | Std |
| S-TX-02 | Veille des changements | Associé, comptables, réviseur fiscal | Std |
| S-TX-03 | Changement et clients concernés | Responsable comptable, comptable | Std |
| S-TX-04 | Bibliothèque et fiche de règle | Comptable, réviseur fiscal, auditeur | Std |
| S-TX-05 | Calendrier des obligations | Associé, comptable, réviseur fiscal | Std |
| S-TX-06 | Préparation des dépôts | Comptable, invité client | Std |
| S-TX-07 | Espace de recherche | Comptable, réviseur fiscal | Pro |
| S-TX-08 | Note d'impact | Associé, comptable | Pro |
| S-TX-09 | Calculateurs | Comptable | Pro |
| S-TX-10 | Plan de mise à jour des processus | Responsable comptable | Pro |
| S-TX-11 | File de revue et charge | Responsable comptable | Pro |
| S-TX-12 | Registre changement et action | Conformité, auditeur | Max |
| S-TX-13 | Salle de contrôle conformité | Conformité | Max |
| S-TX-14 | Centre de rapports | Associé, comptable | Std |

## L.6 Opérations et stocks (11), lot V2

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-OP-01 | Accueil des opérations | Responsable des opérations, magasinier | Std |
| S-OP-02 | Carte des KPI et écarts | Responsable des opérations, propriétaires de KPI | Std |
| S-OP-03 | Espace de revue | Direction des opérations, finance | Std |
| S-OP-04 | Risques de rupture | Magasinier, achats | Std |
| S-OP-05 | Excédents | Magasinier | Std |
| S-OP-06 | Comptages | Magasinier | Pro |
| S-OP-07 | Fiche fournisseur et risques | Achats, finance | Pro |
| S-OP-08 | Capacité et compétences | Responsable des opérations ou de site | Pro |
| S-OP-09 | Expiration des qualifications | Responsable de site, RH | Pro |
| S-OP-10 | Dérive de projet (futur) | Responsable de projet, finance | Max |
| S-OP-11 | Centre de rapports | Direction des opérations | Std |

## L.7 Signaux externes (10), futur

| Code | Écran | Utilisateurs | Offre |
|---|---|---|---|
| S-SG-01 | Accueil de veille | Finance, contrôleur | Std |
| S-SG-02 | Carte d'exposition et liste suivie | Contrôleur | Std |
| S-SG-03 | Fil des signaux | Contrôleur, relecteur | Std |
| S-SG-04 | Note sectorielle | Direction, finance | Std |
| S-SG-05 | Registre des sources | Relecteur | Std |
| S-SG-06 | Fiche d'événement | Finance, contrôleur | Pro |
| S-SG-07 | Analyse d'impact | Finance, contrôleur | Pro |
| S-SG-08 | Pont énergie et ressources | Contrôleur, opérations | Pro |
| S-SG-09 | Vue par secteur | Selon le rôle | Max |
| S-SG-10 | Centre de rapports | Finance, contrôleur | Std |

## L.8 Décision (10)

| Code | Écran | Utilisateurs | Offre | Lot |
|---|---|---|---|---|
| S-DC-01 | Accueil de décision | Direction, sponsor | Std | H2 ; page de la direction en H1 (§3.4) |
| S-DC-02 | Registre des décisions | Sponsor, propriétaires | Std | V1 |
| S-DC-03 | Dossier de décision | Proposant, approbateur | Std | V1 |
| S-DC-04 | Carte des décisions et droits | Administrateur, sponsor | Std | V1 |
| S-DC-05 | Suivi des actions | Responsables d'action | Std | V1 |
| S-DC-06 | Revues de résultat | Responsable de décision, sponsor | Pro | V1 |
| S-DC-07 | Brief mensuel | Direction, sponsor, finance | Pro | Futur |
| S-DC-08 | Mémo exécutif | Responsable de décision | Pro | Futur |
| S-DC-09 | Évaluation d'options | Finance, responsable de parc | Max | Futur |
| S-DC-10 | Centre de rapports | Sponsor, direction | Std | H2 |

---

# Annexe M — Règles fiscales et légales candidates

> **Aucune de ces 30 règles n'est publiée ni active.** La source les a relevées le 26 octobre 2026, presque toutes sur des sites secondaires. Ce document en donne le sujet, jamais le taux, le montant ou la date, pour qu'aucune valeur non vérifiée n'entre dans le produit. Un réviseur algérien qualifié vérifie chaque ligne sur le texte officiel avant toute publication (O-29).

**Confiance donnée par la source :** H, deux sources concordantes ou un résumé d'allure officielle ; M, une source secondaire datée ; L, source ancienne, unique, indirecte ou absente. Répartition : 6 H, 17 M, 7 L.

| Code | Sujet à vérifier | Confiance | Suite prévue |
|---|---|---|---|
| G50-M | Déclaration et paiement mensuels G50, régime réel | H | À vérifier d'abord ; pénalités non tranchées, aucun calculateur |
| G50-Q | Déclaration et paiement trimestriels de TVA, régime simplifié | M | Échéance inconnue |
| TVA-RATE | Taux de TVA | H | Donnée de référence à vérifier |
| TVA-REF | Demande de remboursement de crédit de TVA | M | Revue par le réviseur |
| ONLINE | Télédéclaration et portail Jibayatic | H | À vérifier d'abord |
| IBS-RATE | Taux de l'impôt sur les bénéfices des sociétés | L | Source ancienne ; ne pas afficher comme en vigueur |
| IBS-ADV | Acomptes de l'impôt sur les bénéfices | L | Aucune source ; échéance inconnue |
| G04-G11 | Déclarations annuelles de résultat G04 et G11 | H | À vérifier ; reports annuels possibles |
| G29 | Déclaration annuelle des salaires G29 | H | À vérifier ; reports annuels possibles |
| TRN-HY | Taxes de formation et d'apprentissage | M | Revue par le réviseur |
| DIV-WH | Retenue sur dividendes versés aux résidents | H | À vérifier |
| INV-CERT | Logiciel de facturation certifié | L | Source unique ; réviseurs seulement |
| VAT-FINE | Amendes fixes en matière de TVA | M | Revue par le réviseur |
| REGUL | Régularisation fiscale volontaire | M | Dispositif temporaire ; vérifier s'il est encore ouvert |
| IFU-G8 | Déclaration d'existence, régime forfaitaire | M | Revue par le réviseur |
| IFU-G12 | Déclaration prévisionnelle, régime forfaitaire | M | Revue ; reports annuels possibles |
| IFU-G12B | Déclaration définitive, régime forfaitaire | M | Revue par le réviseur |
| IFU-PAY | Paiement fractionné, régime forfaitaire | M | Revue par le réviseur |
| CNAS-RATE | Taux de cotisation CNAS | M | Revue ; candidat pour un calculateur |
| CNAS-AFF | Affiliation d'un nouveau salarié | M | Revue par le réviseur |
| CNAS-PAY-M | Paiement mensuel CNAS selon l'effectif | M | Revue ; applicabilité par effectif |
| CNAS-PAY-Q | Paiement trimestriel CNAS selon l'effectif | M | Revue ; applicabilité par effectif |
| CNAS-DAS | Déclaration annuelle des salaires CNAS | M | Revue par le réviseur |
| CASNOS | Cotisation des non-salariés | M | Revue par le réviseur |
| CNRC-AC | Dépôt annuel des comptes au CNRC | L | Source ancienne |
| VEH-CT | Contrôle technique périodique des véhicules | M | Revue ; alimente P0-DOC-02 |
| VEH-VIG | Vignette automobile annuelle | M | Revue ; reports annuels possibles |
| VEH-EXIT | Taxe de sortie aux frontières sur le carburant | L | Source unique |
| VEH-INS | Assurance automobile obligatoire | L | Aucun intervalle légal affirmé ; le client saisit la date |
| VEH-DOC | Chronotachygraphe, limiteur, visites médicales, autorisations de transport | L | Aucun intervalle légal affirmé ; le client saisit la date |

**Conséquence pour H1.** Les alertes P0-DOC-01 à P0-DOC-03 fonctionnent sur les dates **saisies par le client** depuis ses propres documents. Elles ne calculent aucune échéance légale. Les cinq sujets de véhicules sont les premiers à vérifier, car ils concernent le pilote.

---

# Annexe N — Exigences et épopées du premier lot

## N.1 Exigences fonctionnelles

« DOIT » est requis pour le lot. « DEVRAIT » est attendu, sauf décision écrite du porteur. Les critères complètent les gates du chapitre 39, ils ne les remplacent pas.

| ID | Exigence | Priorité | Critère d'acceptation |
|---|---|---|---|
| FR-001 | Client, entité et site présents sur chaque actif, ordre, import et action | DOIT | Aucune lecture ni écriture hors de la portée de l'utilisateur, y compris par appel direct à l'API |
| FR-002 | Identifiant d'actif stable et champs de base requis | DOIT | Un véhicule s'importe et se rapproche ; les champs manquants sont visibles, jamais inventés |
| FR-003 | Doublons d'actifs détectés à l'import et à la création | DEVRAIT | Doublons possibles montrés à une personne ; aucune fusion silencieuse |
| FR-004 | Lieu, responsable, classe et cycle de vie traçables | DOIT | Chaque changement crée un événement daté, avec auteur et valeurs avant et après |
| FR-005 | Relevé avec valeur, unité, heure, source et fraîcheur | DOIT | Un relevé périmé ou absent est marqué et ne vaut jamais zéro |
| FR-006 | Plans préventifs par date et par compteur | DOIT | Échéance calculée sur la règle approuvée par le client et des relevés valides |
| FR-007 | Anomalies et inspections avec preuves | DOIT | Anomalie reliée à l'actif, au déclarant, à l'heure, à l'état et aux pièces jointes |
| FR-008 | Ordres de travail à états contrôlés | DOIT | Auteur et heure de chaque transition ; transition invalide refusée |
| FR-009 | Clôture selon le type de travail | DOIT | Main-d'œuvre, pièces, constats, photos et remise en service exigés selon le type |
| FR-010 | La Maintenance publie les événements d'état de l'actif | DOIT | Les Actifs restent propriétaires ; l'état affiché suit l'ordre, sans copie |
| FR-011 | Besoin de pièces sans gestion de stock | DEVRAIT | La demande porte l'ordre ; aucune quantité de stock ne change |
| FR-012 | Définitions de KPI versionnées et typées | DOIT | Formule, version, unité, période, source, fraîcheur et propriétaire affichés |
| FR-013 | Alerte avec règle, preuve, propriétaire, délai et issue | DEVRAIT | Regroupement des doublons ; issue et historique à chaque clôture |
| FR-014 | Tableaux de maintenance montrant l'état des données | DOIT | Donnée absente ou périmée explicite ; jamais affichée comme zéro |
| FR-015 | Rapports gardant coupure, filtres, versions et approbation | DEVRAIT | Une réédition crée une version ; la copie approuvée reste accessible |
| FR-016 | Saisie de terrain N0 et N1 hors ligne | DEVRAIT | Envoi au retour du réseau, sans doublon ; conflits documentés |
| FR-017 | Import de coûts facultatif, séparé de la maintenance | V1B | Réel comptable en lecture ; aucune écriture corrigée ou passée |
| FR-018 | Pont d'écart sur budget approuvé et réel publié | V1B | Composantes égales au total ; réel, estimé et réparti distingués |
| FR-019 | Français, arabe et anglais ; français par défaut, modifiable par l'administrateur du tenant | DOIT | Exigence ajoutée par le porteur, absente de la liste source ; tests S-26 à S-28 |
| FR-020 | Fichier de dépenses de toute l'entreprise | DOIT | Coût par équipement, par lieu et par contrat, part renseignée affichée ; une dépense s'annule, elle ne se modifie pas |
| FR-021 | Clients, fournisseurs, contrats et chantiers communs | DOIT | Une dépense rejoint sa fiche par le code ; un dossier s'ouvre depuis un contrat |
| FR-022 | Chaque chiffre s'ouvre sur ses lignes comptées et écartées | DOIT | La somme des lignes égale la valeur ; un chiffre cité par un dossier reste figé |
| FR-023 | De la décision au résultat | DOIT | Action, responsable, délai, preuve, puis coût prévu face au coût réel |
| FR-024 | Aide à la décision dans chaque domaine du §3.4 | DOIT | Un parcours complet réussi sur un contrat, sans équipement ni anomalie |

**Écart assumé avec la source.** FR-013 et FR-016 y sont « DEVRAIT ». Ce document les traite comme requis pour V1 : une alerte sans propriétaire ni issue contredit le principe de preuve, et la saisie de terrain ne doit pas dépendre du réseau. Le porteur peut revenir à la priorité d'origine.

## N.2 Épopées et ordre de construction

| Épopée | Contenu | Dépend de | Terminé quand | Lot |
|---|---|---|---|---|
| E0 | Client, utilisateurs, arbre d'organisation, droits, audit, navigation | — | Les tests de portée passent ; toute écriture est journalisée | Socle |
| E1 | Import et registre des sources | E0 | Un registre d'actifs importé, avec correspondance traçable et rapport d'erreurs | Socle |
| E2 | Documents et preuves | E0 | Une photo d'anomalie n'est lisible que par les personnes autorisées | Socle |
| E3 | Registre des actifs et relevés | E0, E1 | Import, création et modification acceptés ; identifiant repris par la Maintenance | V1 |
| E4 | Plans préventifs, inspections, anomalies | E3 | Une échéance et une anomalie issues du travail réel du pilote | V1 |
| E5 | Ordres de travail | E3, E4 | États, liste de clôture et historique acceptés | V1 |
| E6 | Saisie terrain et synchronisation | E3 à E5 | Une anomalie et un relevé saisis hors ligne, envoyés une seule fois | V1 |
| E7 | KPI et alertes de base | E4, E5 | Valeur, source, fraîcheur et descente ; cycle d'alerte accepté | V1 |
| E8 | Diagnostic et rapports | E1 à E7 | Rapport tiré des mêmes calculs que les écrans, avec date de coupure | V1 |
| E9 | Contrôle de gestion léger | E1 à E7, coûts du client | Réel, estimé et réparti distingués et testés | V1B |
| E10 | Modules suivants | Condition d'ouverture du lot | Une épopée et une condition propres à chaque module | V2 à V4 |

**Ordre recommandé.** Nommer le pilote et le périmètre → approuver la matrice de propriété → E0 à E3, avec démonstration de l'import → E4 et E5, avec un ordre de travail complet → E6 à E8, puis pilote réel et mesure de départ → E9 si les coûts sont exploitables → décider de la suite sur la base des preuves du pilote.

Les épopées de la source n'incluent ni les comptes utilisateurs complets (§35.6), ni le carnet de conformité du chapitre 29, ni les gates G0 à G7. Ces éléments restent obligatoires.

## N.3 Exclu du premier lot

Comptabilité et grand livre ; paie et ressources humaines ; achats, stocks et fournisseurs complets ; module Opérations complet ; prévision glissante, marge par contrat complète, répartition et scénarios ; créateur libre de tableaux de bord et connecteur Power BI ; Traccar et Flespi, jusqu'à la première mise en service ; publication de règles fiscales, dépôt, conseil ou calculateur ; missions et opinions d'audit ; veille externe ; modèles de panne, durée de vie restante ou recommandation automatique de réparation ; consolidation entre entités ; capacité avancée et qualifications ; suivi individuel des personnes, hors des conditions du §29.7.

L'aide à la décision limitée du §3.4 reste comprise, y compris la marge observée.

---

# Annexe O — Changements des éditions 2 à 8

## O.1 Édition 8

Du 23/12/2026, demandée par le porteur. Elle reporte les décisions du 20 au 23/12/2026 et les écarts constatés pendant la construction, jusque-là tenus dans le dossier du Gate 0. Aucune signature n'est modifiée.

| Sujet | Avant | Maintenant | Où |
|---|---|---|---|
| Périmètre de H1 | Actifs et Maintenance | Aide à la décision dans tous les domaines | §3.4, §19.1, annexe N |
| Positionnement | Plateforme multi-activité | La même, jamais présentée comme un logiciel de maintenance ; ce qui nous distingue est écrit | §3.5 |
| Architecture | Services partagés | Huit mécanismes universels et leurs quatre vérifications | §5.8 |
| Dossier de décision | Né d'une anomalie ou d'une alerte | Sur un actif, un lieu ou un contrat ; données figées ; suivi jusqu'au résultat | §13.7, §14.9 |
| Indicateurs | Contrat d'un indicateur | Registre commun, résultat figé, DP-01 ; FL-08 et FL-09 précisés tels que livrés | §16.1, annexe B |
| Coûts | Coûts importés « si disponibles » | Fichier de dépenses ; neuf étapes d'un arrêt | §16.5 |
| Contrats, clients, fournisseurs | Fournisseur aux Stocks | Fiches communes, module `commercial` | §19.5 |
| Fin de suivi d'un actif | Non dite | Jour de sortie dit par le client | §11.6 |
| Usure | Modèles physiques en H2 | Tendance par mesures manuelles en H1 | §17.10 |
| Règles | Six règles CAE | Neuf règles croisées en plus ; pannes manquées mesurées | §14.12, annexe H |
| Terrain | Application web hors ligne | Règles de conflit détaillées ; application du chauffeur | §9.6, §9.11 |
| Cartes | MapLibre | Valhalla pour les distances | §32.9 |
| Pilote | Six mesures | Huit mesures | §38.6 |
| Personnes | Aucun score | Temps des techniciens réservé à l'atelier et à l'administrateur ; suivi par conducteur éteint et sous conditions | §29.7 |
| Écrans | Statuts jamais par la couleur seule | Une carte colorée par section | §31.2 |
| Développement | Règle courte au §38.1 | Neuf garanties exigées des agents | §33.14 |
| GPS | G4 avant G5, ou après | G4 après la première mise en service | §38.2 |

## O.2 Édition 7

Le porteur fixe le nom du produit : **NextTransit Decisional and Intelligent Plateforme**, abrégé en « NextTransit ». Il remplace « DocteurFlotte » dans tout le document (ARB-01). Le nom du fichier suit. Le logo, dont le texte porte l'ancien nom, est à redessiner. Aucune règle, aucun calcul et aucun module ne change.

## O.3 Édition 6

Elle reporte les décisions du porteur du 19/12/2026, prises après l'approbation du document : secteurs de départ, plan accéléré et recommandations du Gate 0 adoptées comme hypothèses de départ. L'hébergement et les formalités ANPDP (O-04) restent ouverts.

| Sujet | Avant | Maintenant | Où |
|---|---|---|---|
| Secteurs | Un seul pack certifié en premier | Transport, logistique et BTPH, sur un parcours commun | ARB-21, §3.3, G5 |
| Client pilote | Nommé avant le lot V1 | Nommé avant le pilote de 60 jours | §38.3, O-01 |
| Moyens | Équipe de 4 à 6 personnes | Deux personnes et plusieurs agents ; durée à mesurer | §38.1, §38.4, O-05 |
| Ancien dépôt | À examiner | Décidé par trois fiches | O-02 |
| FL-01, FL-02 | OUVERTS | Calculés avec la marque HYPOTHÈSE | §11.6, §16.3, O-03 |
| AM-01, AM-04, AM-05 | PROPOSÉS | Approuvés | §16.3, O-10 |
| Police arabe | À choisir | IBM Plex Sans Arabic | §31.6 |
| FL-14 | Formule de l'annexe B non alignée | Alignée sur ARB-41 | Annexe B |

## O.4 Édition 5

Elle applique une décision du porteur : le produit fonctionne en français, en arabe et en anglais, avec le français par défaut, sauf autre choix de l'administrateur du tenant. Avant, l'anglais n'était pas engagé pour H1 et aucune langue par défaut n'était fixée.

| Sujet | Maintenant | Où |
|---|---|---|
| Langues | Trois langues dès H1 | §1.6, ARB-16, §31.3, FR-019 |
| Langue par défaut | Français, modifiable par l'administrateur du tenant ; choix personnel possible | §31.3, §36.1 |
| Construction et tests | Langues au Gate 1, contrôle des clés, trois tests | §38.2, S-26 à S-28 |
| Relecture des termes | À confier à une personne du métier par langue | O-35 |
| Validation | Six lignes nommées et approuvées le 19/12/2026 ; statut du document mis à jour | En-tête, chapitre 43 |

## O.5 Édition 4

Elle applique une décision du porteur : Flespi reste opérationnel pour les essais et en secours, selon la configuration de l'administrateur SaaS. Cela remplace l'exclusion de la production écrite dans l'édition 3.

| Sujet | Maintenant | Où |
|---|---|---|
| Place de Flespi | Trois modes réglés par l'administrateur SaaS, règles de bascule et de retour | §1.6, §10.9, ARB-52 |
| Délai avant secours | 5 minutes, HYPOTHÈSE réglable | SD-42 |
| Analyse de transfert | Condition d'activation sur des données réelles | O-34 |
| Test | Vérification des trois modes | S-21 |

## O.6 Édition 3

L'édition 3 répond à une critique détaillée du document. Elle ne change ni les principes, ni la pile technique, ni l'ordre des lots.

**Document tronqué.** La critique porte sur une copie arrêtée au §17.6. Le document comptait déjà 43 chapitres et 15 annexes ; M6 est au §17.7. Un contrôle de complétude figure maintenant en tête, pour qu'une copie coupée se voie tout de suite.

| Point soulevé | Réponse | Où |
|---|---|---|
| Marques de statut mélangées | Trois axes et une règle de priorité | §1.4 |
| Sens de « 12.2027 » | Échéance visée, distincte de la date d'édition ; règle de gel | En-tête, O-21 |
| Décisions bloquantes peu visibles | Tableau dès la première page ; décideur, échéance et blocage pour chaque décision | À lire en premier, chapitre 40 |
| Gates et lots définis trop loin | Une page de synthèse, dépendances et règle de saut | §1.7 |
| Statut des KPI par groupe | Statut par identifiant. AM-01, AM-04 et AM-05 sont tous trois PROPOSÉS | §16.3 |
| Définitions de KPI non tranchées | 14 décisions, ARB-38 à ARB-51 | §2.2, §16.4 |
| FL-02 et arrêt planifié | FL-02 OUVERT, non calculé sans O-03 | §11.6, §16.3 |
| Contrôle de gestion léger | Une définition unique, le lot V1B | Chapitre 26 |
| Confiance causale | Preuve, auteur, péremption | §7.5 |
| Seuils par défaut dispersés | Inventaire unique et règle d'activation | Annexe P |
| TimescaleDB | Motif précisé, réexamen prévu dès H2 | ARB-25, §32.8 |
| Flespi | Hors production seulement ; **remplacé par l'édition 4** | §10.9, O-34 |
| Changement de niveau de source | Aucun effet rétroactif | §7.4, §9.5 |
| Débit du chaînage | Plafond, cible à mesurer, repli | §8.6, S-23 |
| Sixième alerte critique | Scénario complet | §14.11 |
| Saisie manuelle unique | Conditions dénombrables | §7.5 |
| Mot « pack » | Défini une fois, qualifié ensuite | §6.4 |
| Titre du chapitre 2 | « Arbitrages et décisions structurantes » | Chapitre 2 |
| Cabinets comptables | Principe avancé au Gate 0 | ARB-24, O-12 |

**Trois réponses différentes de la demande.**

- **Tri des alertes.** La critique proposait de ne pas escalader la sixième alerte avant le tri. Le délai et l'escalade sont maintenus : une alerte critique peut concerner la sécurité et ne doit pas attendre un tri oublié.
- **Débit du chaînage.** La critique proposait d'écrire une valeur « mesurée ». Rien n'a encore été mesuré ; 50 par seconde est donc une cible, remplacée par la mesure à la sortie de G1.
- **Marquage des KPI AM.** L'exemple de la critique plaçait AM-01 et AM-04 en H1 approuvé. Les trois sont des ajouts proposés par la source et attendent l'accord O-10.

## O.7 Édition 2

L'édition 2 intègre trois documents NextTransit qui manquaient à la première livraison du 19 décembre 2026. Les décisions du porteur, la pile technique, les gates et les principes existants ne changent pas.

| Sujet | Avant | Maintenant | Où |
|---|---|---|---|
| Niveaux de source | Déduits, marqués PROPOSÉS | Définis par la source, limites de fraîcheur ajoutées | §7.4 |
| Fiabilité | Trois niveaux sans règle | Conditions et effet de chaque niveau | §7.5 |
| Test T7 | « Non défini » | Séparation des tâches, exécuté par l'Audit | Chapitres 24 et 27 |
| Import | Contrat technique | Six étapes, contrôles rouges et ambres, registre des sources | §9.8 à §9.10 |
| État des véhicules | Quatre disponibilités | Cause d'indisponibilité et effet sur FL-02 | §11.6 |
| Alertes | Classes P0 à P3 | Gravité, délai, cycle de vie, précision vérifiée, 77 règles | §14.11, §14.12, annexe J |
| Décision | Objet et matrice | Sept étapes, formes d'approbation, abstention | §14.10, §14.13 |
| Automatisation | Principes | 13 automatisations, 12 cas d'exception | §15.8, §15.9 |
| Apprentissage | Boucles | Mesures par boucle, échelle de maturité | §13.6 |
| Calcul d'écart | Formules | Exemple chiffré de référence, devenu un test | §16.7, S-10 |
| Indicateurs | 117 | 134 : qualité des données, décision et signaux externes ajoutés ; seuils regroupés | Annexes B et P |
| Rapports | Cités par module | Cycle de vie et 43 rapports | §16.8, annexe K |
| Écrans | Codes cités | Grammaire commune, sièges, index des 112 écrans | §31.8, §31.9, annexe L |
| Modules | Périmètre | Clôture d'ordre, étapes d'audit, veille fiscale, cycle comptable | Chapitres 21 à 28 |
| Fiscalité | Aucun contenu | 30 sujets candidats, sans taux ni date | Annexe M |
| Premier client | Gates techniques | Pilote de 60 jours, six mesures, 18 exigences, 11 épopées | §38.6, annexe N |
| Offre | Trois niveaux | Sept profils et 21 abonnements candidats, sans prix | §37.6 |
| Arbitrages | 25 | 37 | §2.1 |
| Décisions ouvertes | O-01 à O-23 | O-06, O-13 et O-22 closes ; O-24 à O-33 ajoutées | Chapitre 40 |

**Corrections de fond.** FL-24, que la source nomme taux de réussite, devient « part d'alertes suivies d'une action » : elle compte des suites données, pas des alertes justes. Le préavis et la tolérance d'un plan préventif deviennent deux réglages distincts. Le Contrôle de gestion complet reste en V3, avec une condition d'ouverture chiffrée.

---

# Annexe P — Inventaire des seuils par défaut

**Toutes les valeurs de cette annexe sont des HYPOTHÈSES.** Ce ne sont ni des normes, ni des moyennes du marché, ni des obligations légales. C'est le seul endroit où elles sont tenues à jour ; un autre passage qui cite une valeur renvoie ici, et cette annexe fait foi.

**Règle d'activation (ARB-57)**

1. À l'ouverture d'un client, l'assistant présente les seuils du lot activé. Une personne nommée confirme ou change chaque valeur. La réponse est datée et versionnée.
2. Tant qu'un seuil n'est pas confirmé, la règle qui l'utilise tourne en observation : pas d'alerte au client, pas de couleur sur le KPI, mention « seuil non réglé ».
3. **Exception de sécurité :** une alerte critique, un document échu ou une anomalie bloquante sont toujours signalés. La valeur de départ s'applique alors, affichée « non confirmée ».
4. Le résultat garde la version du seuil qui l'a produit. Changer un seuil ne recalcule pas le passé (§7.4).
5. Les seuils sont revus avec le client à la fin du pilote, puis chaque année.

## P.1 Données, preuves et alertes

| ID | Seuil | Valeur de départ | Utilisé par | Lot | Réglé par |
|---|---|---|---|---|---|
| SD-01 | Compteur périmé | 7 jours en N0 et N1 ; 24 heures en N2 et N3 | §7.4, DQ-01, DQ-ODO-01 | V1 | Responsable de parc |
| SD-02 | Âge maximal du relevé qui corrobore une saisie | 30 jours | §7.5, DQ-05 | V1 | Responsable de parc |
| SD-03 | Délai du second acteur | 24 heures | §7.5, DQ-05 | V1 | Responsable de parc |
| SD-04 | Péremption d'une cause « étayée » | 90 jours | §7.5 | V1 | Chef d'atelier |
| SD-05 | Débit du chaînage par tenant | 50 événements par seconde | §8.6, S-23 | V1 | Technique, par mesure |
| SD-06 | Revue du résultat d'une décision | 30 et 90 jours après l'approbation | §13.5, DC-03 | V1 | Sponsor |
| SD-07 | Délais d'alerte | Critique 4 heures ouvrées ; haute 2 jours ; moyenne 5 jours ; exceptions à l'annexe J | §14.11 | V1 | Responsable de parc |
| SD-08 | Budget d'alertes critiques ouvertes | 5 par dépôt | §14.11 | V1 | Responsable de parc |
| SD-09 | Marge de fermeture d'une alerte de seuil | 5 % | §14.12 | V1 | Responsable de parc |
| SD-10 | Revue d'une règle : précision vérifiée ou FL-24 | Sous 50 % sur un trimestre | §14.12, FL-24 | V1 | Responsable de parc |
| SD-11 | Calendrier du pack pays `DZ` | Semaine du dimanche ; week-end vendredi et samedi | §15.7, tous les délais ouvrés | V1 | Administrateur du client |
| SD-13 | Expiration d'un lien de rapport | 30 jours | §16.8 | V1 | Administrateur du client |
| SD-14 | Plein en double probable | Même carte, même quantité, moins de 10 minutes | §9.9 | V1 | Responsable de parc |
| SD-42 | Silence de Traccar avant lecture de Flespi en secours | 5 minutes par appareil, valeur reprise de l'ancien dépôt | §10.9, S-21 | V1 si GPS activé | Administrateur SaaS |

## P.2 Actifs et Maintenance

| ID | Seuil | Valeur de départ | Utilisé par | Lot | Réglé par |
|---|---|---|---|---|---|
| SD-12 | Préavis et tolérance d'un plan, deux réglages distincts | 10 % de l'intervalle pour l'usage ; 7 jours pour le calendrier | FL-03, FL-04, P0-PM-01, P0-PM-02 | V1 | Responsable maintenance (O-03) |
| SD-15 | Réparation répétée | 30 jours, même système | FL-07, P2-REP-01, contrôle de récidive | V1 | Chef d'atelier |
| SD-16 | Couleur de la disponibilité | Orange à 3 points sous la cible, rouge à 8 | FL-01 | V1 | Responsable de parc ; inactif sans cible |
| SD-17 | Arrêt non planifié long | Plus de 5 jours : revue | FL-02 | V1 | Responsable de parc |
| SD-18 | Effectif minimal entre pannes | 5 pannes | FL-15 | V1 | Responsable maintenance |
| SD-19 | Respect du préventif | Rouge sous 80 % | FL-03 | V1 | Responsable maintenance |
| SD-20 | Anomalie critique ouverte | 4 heures ouvrées : escalade | FL-05, P0-DEF-01 | V1 | Responsable de parc |
| SD-21 | Durée d'un ordre | 90e percentile à plus de deux fois la médiane ; ordre à plus de deux fois la médiane de son type | FL-06, P0-WO-01 | V1 | Chef d'atelier |
| SD-22 | Taux de réparation répétée | Revue au-delà de 10 % | FL-07 | V1 | Chef d'atelier |
| SD-23 | Coût et consommation | +15 % sur la classe, deux périodes ; +20 % sur la référence de l'actif, 90 jours | FL-09, FL-10, P0-FUL-01 | V1 | Responsable de parc |
| SD-24 | Charge d'atelier | Planifié sous 50 % : « atelier réactif » ; charge orange au-delà de 3 semaines, rouge au-delà de 6 | FL-12, FL-13 | V1 | Chef d'atelier |
| SD-28 | Réparer ou remplacer | Réparations à partir de 50 % de la valeur de remplacement sur 12 mois | FL-21, P2-COS-01 | V1 | Direction financière |
| SD-29 | Documents à renouveler | 30 jours avant la date saisie | P0-DOC-01 à P0-DOC-03 | V1 | Administration |
| SD-30 | Règles CAE v0 | Paramètres de l'annexe H | CAE-01 à CAE-06 | V1 | Client pilote (O-20) |
| SD-43 | Tendance d'usure | 4 mesures, confiance de 90 % ; jamais moins de 3 mesures | §17.10 | V1 | Chef d'atelier |

Deux réglages n'ont **aucune** valeur de départ, car la source n'en donne pas : le maximum quotidien de compteur par classe (DQ-03, DQ-ODO-02) et les limites d'inspection des freins et des pneus (P0-INS-02, P0-INS-03). Sans saisie du client, ces règles affichent « en attente de réglage ».

Il en va de même pour les réglages ajoutés par l'édition 8 : coût d'une journée d'arrêt, prix attendu au litre et écart permis, délai entre deux dépenses semblables, limite d'usure d'une pièce, et toutes les marges des règles croisées.

## P.3 Contrôle de gestion et Décision

| ID | Seuil | Valeur de départ | Utilisé par | Lot | Réglé par |
|---|---|---|---|---|---|
| SD-25 | Écart à expliquer | 10 % du budget d'origine et plancher du contrôleur ; le plancher n'a pas de valeur de départ | CT-01, CT-VAR-01 | V1B | Contrôleur |
| SD-26 | Écart inexpliqué à la clôture | Relance au-delà de 20 %, 3 jours ouvrés avant la clôture | CT-06, CT-VAR-02 | V1B | Contrôleur |
| SD-27 | Part répartie | Avertissement au-delà de 40 % | CT-08, CT-ALC-01 | V3 | Contrôleur |
| SD-31 | Réponses et revues | Sous 70 % : signalé au sponsor | CT-07, DC-03 | V1 pour DC-03, V3 | Sponsor |
| SD-32 | Prévision | Biais de plus de 5 % dans le même sens, trois mois | CT-11, CT-FCT-01 | V3 | Propriétaire de la prévision |
| SD-33 | Taux de réponse | Sous 60 % pendant deux mois | CT-14 | V3 | Direction financière |

## P.4 Lots ultérieurs

| ID | Seuil | Valeur de départ | Utilisé par | Lot | Réglé par |
|---|---|---|---|---|---|
| SD-34 | Stocks et fournisseurs | Service des pièces rouge sous 85 % ; comptage sous 95 % ; fournisseur sous 85 % sur 90 jours | FL-16, OP-03, OP-04, OP-SUP-01 | V2 | Responsable des stocks |
| SD-35 | Capacité et qualifications | Charge au-delà de 100 % deux semaines ; demande à +10 % deux semaines ; qualification à 60 jours | OP-07, OP-08, OP-CAP-01, OP-QAL-01 | V2 | Responsable des opérations |
| SD-36 | Conflit de départ | Départ sous 3 jours | P0-CNF-01 | V2 | Responsable de parc |
| SD-37 | Tests du journal | T1 tolérance nulle ; T2 fenêtre de 5 jours ; T6 au-delà de 2 % ou d'un plancher ; T8 à moins de 5 % sous une limite ou au-delà de 3 écarts types ; mapping SCF à 95 % | BK-02, BK-03, BK-07, BK-08, AU-12 | V3 | Comptable ou auditeur |
| SD-38 | Audit | Heures au-delà de 110 % ; facteur d'échantillonnage 3,0 ; exception sans suite après 5 jours | AU-02, AU-08, AU-TST-01 | V3 | Responsable d'audit |
| SD-39 | Fiscalité | Préparation sous 50 % à 10 jours ; charge d'une personne au-delà de 40 % ; calculateur retiré sous 100 % des tests | TX-04, TX-07, TX-08 | V4 | Réviseur fiscal |
| SD-40 | Modèles M1 à M6 | Valeurs candidates du chapitre 17, dont 4 % pour une chute de carburant | Chapitre 17 | H2, G6 | Calibration, en `SHADOW` |
| SD-41 | Signaux externes | Couverture de la liste suivie sous 80 % | SG-COV-01 | Futur | Contrôleur |

Les durées de conservation (§37.1), les objectifs de reprise (chapitre 35) et les objectifs de service (chapitre 34) ne sont pas des seuils de règle. Ils restent dans leur chapitre, avec leur propre validation.

---

**Fin du document de référence maître v1.0 – 12.2027.**
