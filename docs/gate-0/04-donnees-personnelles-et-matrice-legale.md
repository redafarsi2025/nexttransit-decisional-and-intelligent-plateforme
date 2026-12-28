# Données personnelles et matrice légale (livrables 5 et 6)

**Ce document prépare le travail d'un professionnel du droit. Il n'est pas un avis juridique.** Les bases juridiques et les durées ne sont pas décidées ici. Source : chapitre 29 du document maître. « Loi 18-07 » s'entend ici modifiée et complétée par la **loi 25-11 du 24 juillet 2025**. La liste à cocher avant toute donnée réelle est dans `13-avant-donnees-reelles.md`.

## 1. Inventaire des données personnelles du premier lot

| N° | Données | Personnes | Où | Finalité | Responsable probable | Sensibilité |
|---|---|---|---|---|---|---|
| D-01 | Nom, adresse e-mail, langue, état du compte | Utilisateurs | `iam` | Accès au service | NextTransit pour le compte ; client pour l'appartenance | Courante |
| D-02 | Empreinte du mot de passe, second facteur, sessions, adresse IP | Utilisateurs | `iam`, `ops.audit_log` | Sécurité | NextTransit | Forte |
| D-03 | Rôle, portée, délégations | Utilisateurs | `iam.role_assignment` | Droits d'accès | Client | Courante |
| D-04 | Affectation d'un actif à une personne | Conducteurs, opérateurs | `assets.asset_assignment` | Responsabilité de l'actif | Client | **Profilage possible** |
| D-05 | Anomalies, inspections et relevés signés par une personne | Conducteurs, techniciens | `maintenance`, `assets` | Entretien, sécurité | Client | **Profilage possible** |
| D-06 | Temps de travail, coût horaire, constats | Techniciens | `maintenance.labour_entry`, `repair_finding` | Coût et qualité | Client | **Forte : rendement au travail** |
| D-07 | Photos | Toute personne visible par accident | `evidence` | Preuve | Client | Variable |
| D-08 | Décisions, approbations, motifs | Responsables | `decision` | Traçabilité | Client | Courante |
| D-09 | Textes libres | Toute personne citée | Commentaires, constats | Travail quotidien | Client | Variable |
| D-10 | Journal des lectures et des actions | Utilisateurs | `privacy`, `ops` | Légalité, sécurité | Client et NextTransit | Forte |
| D-12 | Copies dans les lignes importées, les événements et les preuves | Toute personne citée | `ingest`, `events`, `evidence` | Traçabilité | Client | **Tables en ajout seul : conflit avec l'effacement** |
| D-13 | Position et appareil cachés dans une photo | Auteur de la photo | `evidence` | Aucune | Client | Forte : retirés à l'envoi |
| D-14 | Adresse d'un invité | Invités | `iam.invitation`, `ops.guest_link` | Invitation | Client | Courante |
| D-15 | Contacts chez un fournisseur ou un garage | Tiers | `maintenance` | Réparation | Client | Courante |
| D-16 | Code et nom d'un client ou d'un fournisseur, s'il est une personne physique | Clients et fournisseurs particuliers | `commercial.third_party` ; copies dans `ingest` et dans le fournisseur écrit sur une dépense (`assets.expense`) | Rattacher contrats et dépenses | Client | Courante ; ni coordonnées, ni numéro fiscal ; lecture au carnet |
| D-17 | Dernière position et trajet d'un équipement qui porte un boîtier | Personne qui conduit, jamais nommée | `telemetry.gps_position`, `telemetry.telemetry_inbox` | Localiser un équipement | Client ; essais fictifs seulement | **Forte** : droit à part, lecture au carnet, 30 jours brut et 90 jours (à confirmer) ; ni vitesse, ni nom |
| D-11 | Identifiants fiscaux d'une entreprise individuelle | Entrepreneurs | `org.legal_entity` | Identification | Client | Courante |

**Position d'un véhicule (3.44).** Donnée personnelle dès qu'une personne conduit : **déplacements, profilage possible**. Positions fictives seulement ; éteinte pour un vrai client sans récépissé ANPDP, information des conducteurs et durée de conservation. Flespi est un service tiers, au lieu d'hébergement à établir : analyse de transfert d'abord (O-34).

**Absent du premier lot :** biométrie, santé, permis de conduire, note individuelle de conduite ou de travail.

## 2. Règles appliquées dès la conception

- Aucun indicateur de rendement par personne. Le niveau le plus fin est l'équipe. DC-02, qui montre les dossiers par propriétaire, est soumis à Akram (schéma, question 6).
- Le coût horaire est réservé au contrôleur et au responsable de parc.
- L'écran de photo rappelle d'éviter les visages et les plaques étrangères au sujet.
- Toute lecture de données personnelles est inscrite au carnet (§29.4, S-04). Une liste affichée compte pour une lecture, avec son périmètre.
- Le carnet ne sert jamais à un indicateur, au support commercial ou à l'analyse.
- Développement et démonstration : données fictives.
- **Effacement et ajout seul.** Les événements et les preuves portent un identifiant de personne, jamais son nom. Le nom vit dans `org.person` et `iam.user_identity`, où il peut être anonymisé sans casser le chaînage. Les lignes brutes importées ont une durée de conservation courte, à approuver.

## 3. Flux vers l'extérieur pendant le développement

| Flux | Donnée personnelle | État |
|---|---|---|
| Code et documents vers GitHub | Noms des deux valideurs dans le document maître | Dépôt privé |
| Travail des agents Claude sur le code | Aucune donnée de client ; jeux fictifs | À maintenir |
| Essais de positions par Flespi et TrackBox (3.44) | Aucune chez un client : positions et véhicules fictifs. Un boîtier du porteur envoie un lieu réel : véhicule garé, à lui | Ouvert avec la 3.44 ; la plateforme lit chez Flespi, elle ne lui envoie rien |
| E-mails, sauvegardes, supervision | Aucun tant qu'aucun serveur n'est choisi | Dépend d'O-04 |

## 4. Matrice légale

| Sujet | Référence du document maître | Ce que le produit prévoit | À obtenir d'un professionnel | Bloque |
|---|---|---|---|---|
| Déclaration ou autorisation ANPDP | §29.4, loi 18-07, art. 12 à 14 et 17 | Registre des formalités, verrou S-08 | Régime de chaque traitement | Donnée réelle |
| Base de chaque traitement | §29.4, art. 7 | Champ obligatoire du registre | Base pour salariés et conducteurs | Donnée réelle |
| Délégué à la protection des données | §29.4, loi 25-11, art. 41 bis | Désignation enregistrée | Personne désignée, côté NextTransit et client | Donnée réelle |
| Registres et carnet | §29.4, loi 25-11, art. 41 bis 2 et 41 bis 3 | Deux registres, carnet avec lectures | Modèle et niveau de détail attendus | Donnée réelle |
| Contrat de sous-traitance | §29.4, art. 39 | Contrat versionné | Clauses | Donnée réelle |
| Profilage | §29.4, loi 25-11, art. 3 | Aucune note ni classement ; suivi par conducteur éteint | Régime des lignes D-04 à D-06 | Donnée réelle de ces lignes |
| Violation de données | §29.4, art. 43 ; loi 25-11, art. 45 bis 8 (cinq jours, partie pénale) | Alerte du client dès connaissance | Délai et régime applicables | Donnée réelle |
| Transfert hors d'Algérie | §29.4, art. 44 et 45 | Aucun flux par défaut | Cas de l'e-mail, des sauvegardes et du support | Choix du serveur |
| Durées de conservation | §37.1, O-17 | Réglage par type de donnée | Durées approuvées | Donnée réelle |
| Documents obligatoires des véhicules et engins | §29.2, §29.8 | Types de document par classe, marqués « non relu » | Liste et sources officielles par secteur | Alerte légale active |
| Étude d'impact | §29.4, §29.9 | Modèle à remplir par traitement | Nécessité et contenu | Donnée réelle |
| Information et droits des personnes | §29.4, §29.9 | Registre des demandes | Textes d'information, délais | Donnée réelle |
| Conditions de vente et responsabilité | Non traité par le document maître | — | Contrat client | Vente |

## 5. À lancer maintenant par Akram

1. Choisir le professionnel du droit qui relira ces deux tableaux.
2. Lui demander d'abord le régime ANPDP des lignes D-04 à D-06 : c'est le point le plus long et il bloque le pilote.
3. Choisir les deux délégués possibles.
