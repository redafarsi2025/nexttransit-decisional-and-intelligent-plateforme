# Schéma de données du noyau (livrable 2)

| Champ | Valeur |
|---|---|
| Base | Chapitre 8 et annexe A du document maître |
| Portée | Tables nécessaires au premier lot, et étape où chacune est créée |
| État | À signer par Redha ; les champs d'un actif et les états par Akram |

# 1. Conventions

| Sujet | Règle |
|---|---|
| Schémas PostgreSQL | Un schéma par propriétaire : `iam`, `org`, `packs`, `ingest`, `events`, `evidence`, `assets`, `maintenance`, `decision`, `kpi`, `privacy`, `ops`. La propriété d'une table se lit dans son nom et se contrôle en CI (S-01) |
| Identifiant | `id uuid`, généré en version 7 (`uuidv7()`, fourni par PostgreSQL 18 et 19). Les saisies de terrain apportent leur propre identifiant |
| Client | `tenant_id uuid NOT NULL` et `UNIQUE (tenant_id, id)` sur toute table d'un client. Les clés étrangères entre tables d'un client portent toujours les deux colonnes |
| Isolation | RLS activée **et** forcée. Politique unique, en lecture et en écriture : `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`. Sans contexte, aucune ligne. Le `NULLIF` est nécessaire : après une première transaction, PostgreSQL garde une valeur vide sur la connexion, et la conversion échouerait |
| Suivi | `created_at`, `created_by`, et `version` pour tout objet modifiable |
| Dates | `timestamptz` en UTC ; `date` pour une échéance légale. Fuseau porté par le client |
| Montants | `numeric(18,2)` avec `currency char(3)` ; prix unitaire `numeric(18,4)` |
| Quantités | `numeric` avec `unit_code` ; jamais de nombre flottant |
| Codes | Texte stable en anglais ou en majuscules, contrôlé par un référentiel. Les libellés sont traduits à part |
| Donnée absente | `NULL` avec un motif si utile, jamais 0 |

**Rôles de la base**

| Rôle | Usage | Droits |
|---|---|---|
| `nt_owner` | Migrations seulement | Propriétaire des objets ; n'est jamais utilisé par l'application |
| `nt_app` | API | Sans `BYPASSRLS` ; aucun droit de modification ou de suppression sur les tables en ajout seul |
| `nt_worker` | Jobs | Comme `nt_app`, un seul client par transaction |
| `nt_auth` | Connexion, avant que le client soit connu | Aucun droit sur les tables ; exécute seulement les fonctions étroites ci-dessous |
| `nt_definer` | Propriétaire des fonctions étroites | `NOLOGIN`, `BYPASSRLS` : personne ne peut s'y connecter. Nécessaire, car une fonction du propriétaire reste soumise à la RLS forcée |
| `nt_publisher` | Publication des packs, règles et indicateurs partagés | Seul à écrire dans les tables **V** ; les autres les lisent |
| `nt_backup` | Sauvegarde | Lecture seule (`pg_read_all_data`) avec `BYPASSRLS`, utilisable depuis la machine de sauvegarde seulement |

**Fonctions étroites.** Chacune reçoit une valeur précise, rend le strict nécessaire, fixe son `search_path` et a son test d'abus :

| Fonction | Appelée par | Rend |
|---|---|---|
| Trouver une identité par adresse | `nt_auth` | Identifiant, empreinte du mot de passe, état |
| Inscrire une personne et créer son organisation | `nt_auth` | Identifiants créés |
| Créer, vérifier et consommer un jeton de compte | `nt_auth` | Réussite ou échec, sans dire si l'adresse existe |
| Enregistrer un nouveau mot de passe, après jeton ou ancien mot de passe vérifié | `nt_auth` | Réussite ou échec ; ferme les autres sessions |
| Inscrire, lire, confirmer et retirer un second facteur | `nt_auth` | Réussite ou échec |
| Modifier son propre nom ou sa langue | `nt_auth` | Réussite ou échec |
| Ouvrir, vérifier et révoquer une session | `nt_auth` | Identité et client actif |
| Changer de client actif, après contrôle de l'appartenance | `nt_auth` | Client et état |
| Lister les appartenances d'une personne vérifiée | `nt_auth` | Clients et états |
| Accepter une invitation par son jeton | `nt_auth` | Client et rôle |
| Lister les clients ayant un travail en attente | `nt_worker` | Identifiants de clients seulement |

`nt_app` n'a aucun droit sur `user_identity`, `credential`, `session`, `mfa_factor` et `account_token`. Il lit la vue `iam.tenant_member_view` : nom et adresse des seuls membres du client actif.

Le choix du client suit toujours le même ordre : identité vérifiée, appartenance active vérifiée, transaction ouverte, contexte posé.

# 2. Vue d'ensemble

```mermaid
erDiagram
  user_identity ||--o{ tenant_membership : "appartient"
  tenant ||--o{ tenant_membership : "regroupe"
  tenant_membership ||--o{ role_assignment : "reçoit"
  org_node ||--o{ role_assignment : "limite"
  tenant ||--o{ org_node : "structure"
  org_node ||--o{ org_node : "contient"
  org_node ||--o{ operational_entity : "répond de"
  operational_entity ||--|| asset : "est"
  asset ||--o{ asset_identifier : "porte"
  asset ||--o{ meter_reading : "relève"
  asset ||--o{ asset_document : "justifie"
  asset ||--o{ service_plan : "suit"
  service_plan ||--|{ service_plan_criterion : "se déclenche sur"
  asset ||--o{ inspection : "contrôle"
  inspection ||--|{ inspection_measurement : "mesure"
  measurement_point ||--o{ inspection_measurement : "situe"
  measurement_point ||--o{ inspection_limit : "se compare à"
  asset ||--o{ defect : "signale"
  asset ||--o{ work_order : "reçoit"
  asset ||--o{ downtime_event : "immobilise"
  defect }o--o| work_order : "traitée par"
  service_plan ||--o{ due_item : "prévoit"
  due_item }o--o| work_order : "faite par"
  work_order ||--o{ labour_entry : "temps"
  work_order ||--o{ part_requirement : "pièces"
  work_order ||--o{ maintenance_cost_detail : "autres coûts"
  work_order ||--o| technical_release : "remis en service"
  rule_version ||--o{ rule_evaluation : "produit"
  rule_evaluation ||--o| alert : "lève"
  alert }o--o{ control_case : "instruite dans"
  control_case ||--o{ decision : "aboutit à"
  decision ||--o{ action : "engage"
  decision ||--o{ outcome : "se mesure par"
  action |o--o{ outcome : "précisée par"
  evidence }o--o{ control_case : "appuie"
```

# 3. Les tables

Portée : **G** global, **C** client, **V** versionné partagé, **T** technique. « Ajout seul » : ni modification ni suppression possible par l'application.

## 3.1 Étape 1 — Socle

| Table | Portée | Colonnes propres | Contraintes |
|---|---|---|---|
| `iam.user_identity` | G | `email`, `email_verified_at`, `display_name`, `status` | Adresse unique sans tenir compte de la casse |
| `iam.credential` | G | `user_id`, `kind`, `secret_hash`, `changed_at` | Argon2id |
| `iam.session` | G | `user_id`, `token_hash`, `active_tenant_id`, `expires_at`, `revoked_at` | Jeton stocké en empreinte |
| `iam.mfa_factor` | G | `user_id`, `kind`, `secret_encrypted`, `confirmed_at` | Obligatoire pour les rôles privilégiés |
| `iam.account_token` | G | `user_id`, `purpose`, `token_hash`, `expires_at`, `used_at` | Usage unique : vérification, récupération |
| `iam.tenant` | C | `name`, `country_code`, `timezone`, `currency`, `default_locale`, `status` | `default_locale` vaut `fr` à la création ; `fr`, `ar` ou `en` |
| `iam.tenant_membership` | C | `user_id`, `status`, `locale`, `joined_at`, `revoked_at` | `UNIQUE (tenant_id, user_id)` ; langue facultative |
| `iam.invitation` | C | `email`, `role_code`, `org_node_id`, `token_hash`, `expires_at`, `accepted_at` | Usage unique |
| `iam.role`, `iam.permission`, `iam.role_permission` | G | `code` | Rôles du §31.5 ouverts en H1 |
| `iam.role_assignment` | C | `membership_id`, `role_code`, `org_node_id`, `valid_from`, `valid_to`, `delegated_by` | Couple rôle × nœud (§6.7) |
| `iam.support_access_grant` | C | `reason`, `scope`, `granted_by`, `expires_at`, `revoked_at` | Accès temporaire et visible (§30.4) |
| `org.org_node` | C | `type`, `parent_id`, `code`, `name`, `valid_from`, `valid_to` | Types : `LEGAL_ENTITY`, `BUSINESS_UNIT`, `SITE`, `TEAM` ; aucune boucle. Voir question 1 |
| `org.legal_entity` | C | `org_node_id`, `legal_form`, `nif`, `nis`, `rc` | Identifiants fiscaux facultatifs au départ |
| `org.operational_entity` | C | `entity_type`, `org_node_id`, `label` | Un seul rattachement de responsabilité (ARB-19) |
| `org.person` | C | `display_name`, `kind`, `employer`, `membership_id` | Salarié, conducteur ou prestataire, **avec ou sans compte** (ARB-15) |
| `org.person_policy` | C | `people_allowed`, `legal_reference`, `created_by` | Ajout seul. Fermé au départ : nommer une personne demande la référence de la formalité ANPDP (3.7) |
| `org.entity_relation` | C | `from_id`, `to_id`, `relation_type`, `valid_from`, `valid_to` | Deux entités du même client |
| `packs.pack`, `packs.pack_version` | V | `code`, `kind`, `version`, `content`, `content_hash`, `published_at` | Version immuable après publication |
| `packs.pack_activation` | C | `pack_version_id`, `activated_at`, `activated_by` | Plusieurs packs actifs possibles |
| `packs.taxonomy_item` | V | `taxonomy`, `code`, `parent_code`, `position`, `label_fr`, `label_ar`, `label_en`, exemples dans les trois langues, `retired_at` | Trois libellés obligatoires. Première liste : `ASSET_SYSTEM` (3.3). Un code se retire, il ne s'efface pas |
| `packs.unit_definition` | G | `code`, `dimension`, `factor` | Une seule conversion par mesure |
| `packs.setting_version` | C | `key`, `value`, `status`, `version`, `effective_from`, `set_by`, `confirmed_by` | Ajout seul : chaque changement est une nouvelle version ; `HYPOTHESIS` ou `CONFIRMED` (annexe P) |
| `ops.business_calendar`, `ops.calendar_day` | C | `weekend_days`, `working_hours`, `date`, `kind` | Pack `DZ` : vendredi et samedi, HYPOTHÈSE |
| `ingest.source_system` | C | `kind`, `source_level`, `owner_id`, `expected_every` | Niveau N0 à N3 ; propriétaire obligatoire |
| `ingest.ingestion_batch` | C | `source_id`, `legal_entity_id`, `site_node_id` facultatif, `file_id`, `file_hash`, `mapping_version`, `status`, `row_count` | États de l'annexe D ; publication refusée avec un contrôle rouge ouvert |
| `ingest.source_record` | C | `batch_id`, `row_number`, `raw`, `status`, `issues` | Ajout seul pour `raw` |
| `ingest.column_mapping` | C | `source_id`, `version`, `mapping` | Proposée au fichier suivant |
| `ingest.idempotency_ledger` | C | `source_id`, `key`, `result_ref` | `UNIQUE (tenant_id, source_id, key)` ; jamais partitionnée |
| `events.outbox_event` | C | Enveloppe du §8.1, `published_at` | Écrite dans la transaction métier |
| `events.event_log` | C | Enveloppe, `tenant_sequence`, `previous_hash`, `payload_hash` | Ajout seul ; `UNIQUE (tenant_id, tenant_sequence)` |
| `events.event_sequence` | C | `last_sequence`, `last_hash` | Une ligne par client, verrouillée en fin de transaction |
| `events.consumer_receipt` | C | `consumer`, `event_id`, `processed_at` | `UNIQUE (tenant_id, consumer, event_id)` |
| `events.dead_letter` | C | `event_id`, `consumer`, `error`, `attempts`, `resolved_at` | Lève une alerte d'exploitation |
| `evidence.file_object` | C | `storage_key`, `sha256`, `mime_type`, `size_bytes`, `scan_status` | Nom non devinable ; illisible avant analyse |
| `evidence.evidence` | C | `kind`, `content_hash`, `snapshot`, `file_id`, `captured_at`, `source_level` | Ajout seul |
| `evidence.evidence_link` | C | `evidence_id`, `object_type`, `object_id` | Ajout seul ; lien générique vérifié par déclencheur (règle 1) |
| `evidence.attachment` (3.36, remplace les trois lignes ci-dessus pour les pièces jointes) | C | une clé par enregistrement prouvé, `nature`, `file_name`, `mime_type`, `sha256`, `storage_key`, `scanned_with`, retrait | N'existe que pour un fichier contrôlé ; écart n° 29 |
| `ops.audit_log` | C | `actor_id`, `action`, `object_type`, `object_id`, `before`, `after`, `ip` | Ajout seul |
| `privacy.processing_activity_log` | C | `actor_id`, `operation`, `purpose`, `subject_type`, `subject_id`, `at` | Ajout seul ; **lectures comprises** ; jamais réutilisée pour des indicateurs (§29.4) |
| `privacy.processing_register`, `privacy.authority_filing`, `privacy.dpo_designation`, `privacy.retention_policy` | C | Champs du §29.4 et du §29.5 | Verrou avant toute donnée réelle (S-08) |

## 3.2 Étape 2 — Première tranche, complétée à l'étape 3

| Table | Portée | Colonnes propres | Contraintes |
|---|---|---|---|
| `assets.asset_class` | C | `code`, `meter_kinds`, `primary_meter`, `max_daily_usage` par compteur, `required_documents`, `required_identifiers` | Zéro, un ou plusieurs compteurs parmi `KM`, `HOURS`, `CYCLES`. L'usage maximal signale un relevé impossible (DQ-ODO-02) ; aucune valeur de départ |
| `assets.asset_meter` | C | `asset_id`, `kind`, `unit_code`, `active` | Un compteur par type et par actif |
| `assets.asset` | C | `entity_id`, `class_id`, `internal_code`, `lifecycle`, `make`, `model`, `model_year`, `commissioned_on` | `UNIQUE (tenant_id, internal_code)` ; cycle de vie de l'annexe D |
| `assets.asset_identifier` | C | `asset_id`, `kind`, `value_normalized`, `valid_to` | Unique par client et par type tant qu'il est actif |
| `assets.asset_assignment` | C | `asset_id`, `person_id` ou `team_node_id`, `starts_at`, `ends_at`, `voided_at` | Une personne ou une équipe, jamais deux à la fois ; une erreur s'annule avec son motif (3.7) |
| `assets.asset_movement` | C | `asset_id`, `from_node_id`, `to_node_id`, `departed_at`, `arrived_at`, `received_by` | Ne change pas le cycle de vie ; le site ne change qu'à l'arrivée confirmée (3.7) |
| `assets.asset_stay` (vue) | C | `asset_id`, `left_by`, `org_node_id`, `starts_at`, `ends_at` | Sur quel site était l'actif, et de quand à quand ; lue des arrivées confirmées, rien n'est recopié (3.7b) |
| `assets.meter_reading` | C | `asset_meter_id`, `source_id`, `value`, `unit_code`, `read_at`, `source_level`, `quality`, `corrects_id`, `evidence_id` | Ajout seul ; une correction est un nouveau relevé |
| `assets.meter_reading_review` | C | `reading_id`, `verdict`, `reason`, `reviewed_by`, `reviewed_at` | Ajout seul : accepte ou rejette un relevé en quarantaine sans le modifier |
| `assets.asset_document` | C | `asset_id`, `type_id`, `reference`, `valid_from`, `expires_on`, `without_expiry` | « Expiré » et « absent » distincts ; le fichier attend la 3.36 |
| `assets.document_type`, `assets.document_requirement` | C | `nature`, `name`, `notice_days` ; `class_id`, `type_id` | Réglages du client, aucune valeur proposée (3.7) |
| `assets.duplicate_candidate` | C | `existing_asset_id`, `proposed`, `source_record_id`, `other_asset_id`, `reason`, `resolution`, `resolved_by` | Le second terme est une ligne d'import, une saisie proposée ou un autre actif. L'actif refusé n'est pas créé. Jamais de fusion automatique |
| `maintenance.service_plan` | C | `asset_id` ou `class_id`, `name`, `version`, `status` | Contient un ou plusieurs critères ; le premier atteint déclenche |
| `maintenance.service_plan_criterion` | C | `plan_id`, `kind`, `interval`, `unit_code`, `notice`, `tolerance` | `kind` : `KM`, `HOURS`, `CYCLES`, `DAYS`. Préavis et tolérance séparés (ARB-39) |
| `maintenance.service_baseline` | C | `plan_id`, `asset_id`, `meter_values`, `done_on`, `source`, `work_order_id` | Dernier entretien connu, déclaré ou issu d'un ordre ; « inconnu » est un état permis |
| `maintenance.due_item` | C | `plan_id`, `asset_id`, `criterion_id`, `due_value`, `due_on`, `projected`, `status`, `work_order_id`, `completed_at`, `within_tolerance` | L'échéance ouverte se reconstruit ; l'échéance faite est conservée pour FL-03 |
| `maintenance.work_order_service` | C | `work_order_id`, `asset_id`, `plan_id`, `plan_version`, `plan_name`, `plan_work` | Entretiens traités par un ordre préventif (3.5) ; un seul ordre ouvert par entretien. Version et texte du plan figés par la base le jour de l'ordre |
| `maintenance.service_setting` | C | `usage_days`, `created_by`, `created_at` | Ajout seul (3.5) : jours de relevés pour l'usage moyen ; vide, il se mesure depuis le dernier entretien |
| `maintenance.measurement_point` | C | `class_id`, `system_code`, `name`, `position`, `method`, `conditions`, `unit_code`, `retired_at` | Quoi mesurer, où et comment (3.6). Ne se modifie pas : se retire. Unité dans la liste commune `MEASUREMENT_UNIT` |
| `maintenance.inspection_limit` | C | `point_id`, `asset_id`, `back_to_class`, `low_limit`, `low_warning`, `high_warning`, `high_limit`, `reading_error`, `validity_days` | Ajout seul (3.6). Limites fixées par le client, jamais par défaut ; celles d'un actif l'emportent sur celles de sa classe |
| `maintenance.inspection` | C | `asset_id`, `inspected_at`, `note`, `recorded_by` | Un passage devant l'actif ; ses mesures s'écrivent en une fois |
| `maintenance.inspection_measurement` | C | `inspection_id`, `point_id`, `value`, `limit_id`, `verdict`, `replaces_id`, `discarded_at`, `discard_reason` | Limite et jugement posés par la base, figés ; une mesure fausse s'écarte avec son motif |
| `maintenance.defect` | C | `asset_id`, `severity`, `system_code`, `reported_by`, `reported_at`, `status`, `work_order_id` | Le déclarant ne baisse pas la gravité. `system_code` se corrige au tri, puis se fige au rattachement (3.3) |
| `maintenance.work_order` | C | `number`, `asset_id`, `type`, `origin`, `planned`, `status`, `priority`, `assigned_to`, `no_parts_reason`, `previous_work_order_id` | États de l'annexe D ; « aucune pièce nécessaire » est déclaré (M-07) ; lien vers la réparation précédente (M-09) |
| `maintenance.work_order_transition` | C | `work_order_id`, `from`, `to`, `actor_id`, `at`, `reason` | Ajout seul |
| `maintenance.work_order_operation` | C | `work_order_id`, `description`, `status` | — |
| `maintenance.labour_entry` | C | `work_order_id`, `person_id`, `started_at`, `ended_at`, `hours`, `hourly_cost` | Donnée personnelle |
| `maintenance.part_requirement` | C | `work_order_id`, `designation`, `quantity`, `unit_price`, `supplier`, `supply` | `supply = MANUAL` en V1 ; aucun stock créé |
| `maintenance.maintenance_cost_detail` | C | `work_order_id`, `category`, `supplier`, `description`, `amount`, `currency`, `document_id` | Réparation en garage extérieur, dépannage, transport. Entre dans FL-08, FL-09 et CAE-02 |
| `maintenance.repair_finding` | C | `work_order_id`, `cause`, `causal_confidence`, `system_code` | Confiance : inconnue, possible, étayée, confirmée. `system_code` : le système réparé, qui peut différer de celui de l'anomalie |
| `maintenance.technical_release` | C | `work_order_id`, `signed_by`, `signed_at`, `exception_reason` | Signataire différent du technicien, sauf exception motivée |
| `maintenance.downtime_event` | C | `asset_id`, `started_at`, `planned_end_at`, `ended_at`, `planned`, `cause` | Une seule période ouverte par actif |
| `decision.rule_registry`, `decision.rule_version` | V | `code`, `version`, `definition`, `effective_from`, `effective_to`, `status` | Immuable après publication |
| `decision.rule_evaluation` | C | `rule_version_id`, `object_type`, `object_id`, `asset_id` facultatif, `result`, `inputs`, `inputs_hash`, `evaluated_at` | Ajout seul ; cinq résultats du §14.3 |
| `decision.alert` | C | `rule_code`, `object_type`, `object_id`, `period_key`, `severity`, `owner_membership_id`, `due_at`, `snoozed_until`, `snooze_reason`, `status`, `outcome`, `recurrence` | Une seule alerte ouverte par règle, objet et période (S-11). L'objet est toujours renseigné, avec la même liste que l'évaluation : actif, ordre, anomalie, échéance, source, dossier. Deux ordres en retard d'un même actif donnent deux alertes. Voir question 2 |
| `decision.alert_evaluation` | C | `alert_id`, `evaluation_id` | Relie l'alerte à chaque évaluation qui l'a levée ou mise à jour |
| `decision.control_case`, `decision.case_item` | C | `question`, `legal_entity_id`, `entity_id`, `owner_membership_id`, `due_at`, `status` ; lien vers alerte ou preuve | États de l'annexe D |
| `decision.decision_option`, `decision.decision`, `decision.decision_approval` | C | Options, motif, décideur, `expected_effect`, `review_on`, `inputs_hash`, versions utilisées | Refus sans motif, preuve ou approbateur |
| `decision.decision_right` | C | `role_code`, `org_node_id`, `limit_amount`, `criticality`, `valid_from` | Versionnée ; n'affecte pas un dossier ouvert (S-17) |
| `decision.action` | C | `decision_id`, `kind`, `owner_membership_id`, `due_at`, `status`, `work_order_id` | Une action a un responsable et une échéance (DC-02) |
| `decision.outcome`, `decision.value_entry` | C | `decision_id`, `action_id` facultatif, `measured_at`, `amount`, `nature`, `reviewed_by` | Une abstention se revoit aussi, sans action (§14.10). Non mesurable distinct de zéro ; alimente DC-03 |
| `kpi.kpi_definition`, `kpi.kpi_version` | V | `code`, `formula`, `unit`, `direction`, `status` | Version datée |
| `kpi.kpi_run`, `kpi.kpi_result`, `kpi.kpi_input_link` | C | `period`, `scope`, `value`, `status`, lignes incluses et exclues | Descente jusqu'à la ligne |
| `ops.asset_state_current`, `ops.asset_state_history` | C | `lifecycle`, `availability`, `cause`, `as_of`, `freshness`, `nature`, `source_level` | Projection : supprimée puis reconstruite à l'identique (S-07) |
| `ops.notification` | C | `recipient_id`, `alert_id`, `channel`, `status` | Langue du destinataire |

## 3.3 Étape 3 — Compléments

| Table | Portée | Rôle |
|---|---|---|
| `ops.device_client`, `ops.sync_operation`, `ops.sync_conflict` | C | Saisie hors ligne : appareil, opération rejouable, conflit montré |
| `packs.workflow_template` | V | Modèles partagés, sans donnée de client |
| `ops.workflow_definition`, `ops.workflow_version`, `ops.workflow_instance`, `ops.workflow_transition` | C | Procédures propres au client, copiées d'un modèle ou créées ; une instance garde sa version |
| `privacy.data_subject_request`, `privacy.data_breach`, `privacy.legal_hold` | C | Demandes des personnes, violations, conservations bloquées ; avant toute donnée réelle |
| `ops.platform_role_assignment` | G | Rôles de l'équipe NextTransit ; aucun accès aux données d'un client sans accès de support accordé |
| `ops.shift`, `ops.shift_handover` | C | Passation, forme simple |
| `ops.report`, `ops.report_version` | C | Rapports approuvés et réédités |
| `ops.guest_link`, `ops.guest_access_log` | C | Une demande par lien, expiration, révocation |

**Reporté avec son lot ou son gate :** télématique (G4), modèles physiques (G6), écarts et budgets (V1B), stocks, missions, comptabilité, audit, fiscalité, abonnements détaillés, ainsi que les tables `domain` et `process` du §8.3 (liste de codes suffisante au premier lot).

# 4. Les champs d'un actif (O-08)

| Champ | À la création | Remarque |
|---|---|---|
| Identifiant interne | Obligatoire | Unique chez le client |
| Classe | Obligatoire | Fixe le compteur et les documents |
| Entité juridique et dépôt | Obligatoires | Par le nœud de rattachement |
| Cycle de vie | Obligatoire | « Brouillon » au départ |
| Compteurs | Obligatoire | Viennent de la classe ; un porteur peut avoir kilomètres et heures |
| Immatriculation, châssis, numéro de série | Facultatifs | Réclamés selon la classe |
| Premier relevé | Facultatif | Sans relevé, aucune échéance au compteur n'est calculée |
| Marque, modèle, année, mise en service | Facultatifs | Affichés comme manquants |

# 5. Règles vérifiées par la base elle-même

1. Une référence ne peut pas pointer vers un autre client : par clé composite, ou par déclencheur pour les liens génériques (`evidence_link`, `alert`). Un propriétaire est toujours une **appartenance** au client, jamais l'identité globale.
2. Les tables en ajout seul refusent modification et suppression, même par erreur de code.
3. Une seule immobilisation ouverte, une seule affectation ouverte, une seule alerte ouverte par règle, objet et période.
4. Une date de fin ne précède jamais un début.
5. Une quantité, un coût et une durée ne sont jamais négatifs.
6. Une langue, un état ou un compteur hors liste est refusé.

# 6. Questions pour la signature

| N° | Question | Proposition |
|---|---|---|
| 1 | Le document maître liste `organization`, `business_unit` et `site` comme trois tables. Une seule table d'arbre suffit-elle ? | Oui : `org_node` typé, car la portée rôle × nœud traverse tous les niveaux (§6.7). L'écart sera reporté dans le document |
| 2 | L'inventaire du §8.3 n'a pas de table d'alerte, alors que le §14.12 décrit son cycle de vie complet | Ajouter `decision.alert`, distincte du signal et de la notification |
| 3 | `signal` et `correlation` sont-ils utiles au premier lot ? | Non : l'évaluation lève l'alerte, et le dossier regroupe les alertes. Les deux tables viennent avec la corrélation entre modules |
| 4 | Qui lit le coût horaire d'une personne ? | Le contrôleur et le responsable de parc ; les autres voient le coût total de l'ordre |
| 5 | Que fait-on d'un coût horaire non renseigné ? | Le coût de main-d'œuvre est « non calculable ». Aucun tarif par défaut : l'ancien MVP appliquait 1 500 DZD par heure sans que le client l'ait saisi |
| 6 | DC-02 montre les dossiers par propriétaire. Est-ce un suivi individuel ? | À trancher par Akram. Proposition : le propriétaire voit les siens, le responsable voit la liste de travail, aucun classement de personnes |
