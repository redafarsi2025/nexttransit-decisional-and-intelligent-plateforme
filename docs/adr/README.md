# Décisions d'architecture (livrable 1)

Les 24 décisions du §39.2, rédigées pour signature. « Proposée » : la recommandation est prête. « Après essai » : la signature attend l'essai de la pile (`docs/gate-0/05-dependances.md`, partie 5).

| ADR | Décision | Pourquoi | Ce qu'on accepte en échange | État |
|---|---|---|---|---|
| 001 | Table propriétaire, outbox et journal d'événements en ajout seul ; projections reconstructibles. Pas d'event sourcing intégral | Une seule vérité par donnée, histoire conservée | Les projections ont un léger retard | Acceptée |
| 002 | Monolithe modulaire : une API, un worker, un site web | Deux personnes doivent pouvoir l'exploiter | Les modules se déploient ensemble | Acceptée |
| 003 | Évaluateur de règles interne, déclaratif, en TypeScript pur | Explicable, testable, sans licence | Moins de fonctions qu'un moteur du marché | Acceptée |
| 004 | Machines à états internes, définitions versionnées | Une instance garde sa version | Pas d'éditeur visuel en H1 | Acceptée |
| 005 | Identité globale et appartenances ; aucun `tenant_id` sur l'utilisateur | Une personne peut travailler pour plusieurs organisations | Une étape de choix de l'organisation | Acceptée |
| 006 | RLS forcée et contexte par transaction ; quatre rôles de base distincts | L'isolation ne dépend pas d'un oubli dans le code | Toute requête passe par une transaction | Acceptée, essai réussi |
| 007 | Traccar auto-hébergé, base séparée, webhook et réconciliation ; Flespi en essais et secours | §10 | Avancé le 28/12/2026 : mission 3.44 | Acceptée |
| 008 | Jumeau DT-0 et DT-1 en H1 | Suffit aux décisions du premier lot | Aucune simulation | Acceptée |
| 009 | Fichiers derrière une interface compatible S3. SeaweedFS avec la mission 3.36, y compris en développement | Même comportement partout | 301 Mo de plus à télécharger | Acceptée le 27/12/2026 |
| 010 | Valkey et BullMQ pour les tâches ; la base reste la source de vérité | Libre, répandu | Un service de plus à surveiller | Acceptée, essai réussi |
| 011 | Node 26 LTS, version figée | Node 22 arrive en fin de vie le 30/04/2027 | Mise à jour du poste | Acceptée, essai réussi |
| 012 | PostgreSQL 19 et PostGIS 3.7 ; repli documenté sur 18 | Version courante | Un mois de recul seulement | Acceptée, essai réussi |
| 013 | Aucune migration de code de l'ancien dépôt ; données par import contrôlé | §1.3 et fiches O-02 | Réécriture | Acceptée par les fiches O-02 |
| 014 | Publication d'une règle légale par une personne qualifiée | Risque pour le client | Règles légales inactives au départ | Acceptée |
| 015 | Aucun agent IA dans le produit en H1 | Le parcours doit fonctionner sans IA | — | Acceptée |
| 016 | `dbmate` : migrations en SQL simple, un dossier par module, seulement vers l'avant ; une migration publiée est verrouillée par son empreinte en CI | Licence MIT, relecture facile, indépendant du langage | Retour arrière par une nouvelle migration ou une restauration | Acceptée, essai réussi |
| 017 | Un dossier et un schéma de base par module ; imports interdits contrôlés en CI | Permet plusieurs agents en parallèle | Contrats à écrire avant | Acceptée |
| 018 | Outbox dans la transaction métier ; consommateurs idempotents avec reçu | Ni perte, ni doublon | Publication différée | Acceptée |
| 019 | Application web installable ; identifiant créé par le téléphone ; conflit montré | Pas d'application de magasin à publier | Limites des navigateurs mobiles, à essayer sur de vrais téléphones | Acceptée |
| 020 | Montants en `numeric` avec devise ; arrondi à l'affichage et à la comptabilisation seulement | Aucun écart de centimes | Bibliothèque décimale côté TypeScript | Acceptée |
| 021 | Chaînage des événements significatifs, par client ; télématique scellée par lot | Preuve sans bloquer le débit | Débit par client plafonné, à mesurer (S-23) | Acceptée |
| 022 | Registre unique des indicateurs, formule versionnée | Même chiffre à l'écran, au rapport et à l'export | — | Acceptée |
| 023 | Registre réglementaire commun aux règles légales et fiscales | Une seule chaîne de publication | — | Acceptée |
| 024 | Partitionnement natif si la mesure le demande ; pas de TimescaleDB en H1 | Licence et prise en charge de PostgreSQL 19 non établies | Réexamen en H2 | Acceptée |

**Ajoutée pendant le cadrage**

| ADR | Décision | Pourquoi | État |
|---|---|---|---|
| 025 | TypeScript 6.0 au départ, 7 quand NestJS et `typescript-eslint` l'accepteront | Incompatibilités déclarées par les éditeurs | Acceptée |

**Révision proposée le 23/12/2026** (la fusion vaut accord)

| ADR | Ce qui change | Ce qui ne change pas |
|---|---|---|
| 019 | La même application web peut aussi être publiée pour Android dans une enveloppe (Trusted Web Activity), mission 3.42. Motif : application Android du chauffeur, demandée par le porteur | Un seul code ; l'installation sans magasin reste possible ; identifiant créé par le téléphone ; conflit montré ; pas d'application native |

Signature : accord du 20/12/2026 sur l'ensemble, sauf ADR-009, acceptée le 27/12/2026 par le porteur, avec l'accord d'Akram : stockage privé sur le serveur de l'application. SeaweedFS 4.59, essayé avec la mission 3.36 ; version choisie par Claude sur délégation, à revoir par Redha.
