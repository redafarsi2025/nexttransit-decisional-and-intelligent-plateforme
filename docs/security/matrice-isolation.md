# Matrice d'isolation (document maître, §33.4)

Les essais sont dans `tests/isolation/` et tournent à chaque `pnpm verify` sur une base neuve. Un seul échec bloque.

| Scénario du §33.4 | État | Essai, ou livraison qui l'apportera |
|---|---|---|
| Lecture croisée sur les tables critiques | Couvert pour les 15 tables d'un client qui existent, les 7 des journaux, et pour chaque route | `tables.test.ts` et `journal.test.ts`, « aucune fuite entre deux clients », avec `nt_app` et `nt_worker` ; `http.test.ts`, « la session d'un autre client n'atteint rien » |
| Écriture, modification et suppression croisées | Couvert pour les mêmes tables, clés étrangères comprises | `tables.test.ts` ; `authorization.test.ts`, « clients croisés » |
| Export CSV et JSON | **Non couvert : aucun export n'existe** | Première livraison avec un export ; export d'un client à l'étape 5 |
| Accès aux fichiers | Couvert pour les fichiers importés, gardés dans la base avec leur lot. **Pièces jointes non couvertes : aucun stockage de fichiers** (ADR-009) | `import.test.ts`, « droits et isolation » : un autre client ne lit ni ne touche un lot, même avec son identifiant ; le même fichier chez deux clients reste séparé ; pièces jointes avec la mission qui tranchera ADR-009 |
| Recherche, index, cache et clés | **Non couvert : ni recherche, ni cache.** Valkey ne garde que des compteurs de tentatives et la file des e-mails | Livraison qui ajoute le premier |
| Tâches de A vers B | Couvert | `jobs.test.ts`, avec BullMQ et Valkey réels |
| Réutilisation d'une connexion entre clients | Couvert | `jobs.test.ts`, une seule connexion pour toutes les tâches ; `tenantLeaks`, « lecture après une transaction terminée » |
| Correspondance Traccar et appareil inconnu | **Hors du premier lot** | Après la première mise en service |
| Falsification de `tenant_id` | Couvert dans la base, les tâches et les routes : en-tête, paramètre et corps | `authorization.test.ts`, « client falsifié » ; `jobs.test.ts` ; `http.test.ts`, « client actif » |
| Accès par un rôle privilégié non autorisé | Couvert pour les rôles de la base et ceux du client ; un rôle privilégié ou un accès support sans second facteur vérifié n'entre pas | `authorization.test.ts`, « rôles de la base » et « élévation » ; `accounts.test.ts`, « invitation » et « droits de la base » ; `catalog.test.ts` ; `second-factor.test.ts` |
| Accès support expiré ou révoqué | Couvert | `authorization.test.ts`, « accès support » |
| Accès support visible dans un journal | Couvert : l'accès et chaque action faite avec lui sont dans le journal d'audit du client | `journal.test.ts`, « inscrit chaque changement d’une donnée sensible avec son acteur » |
| Journaux et événements d'un client | Couvert pour les 7 tables, avec `nt_app` et `nt_worker` ; tâche d'événement altérée vers un autre client | `journal.test.ts`, « journaux » ; `events.test.ts`, « lettre morte » |

## Les règles et l'endroit où elles sont tenues

| Règle | Où |
|---|---|
| Un client ne voit que ses lignes | Politique de chaque table, contexte posé par `withTenant` seulement |
| Un rôle vaut pour son nœud et ses descendants ; dates, client et appartenance relus à chaque décision | `modules/identity/src/authorization.ts` |
| Un nœud terminé, avec ce qu'il contient, se lit encore mais ne se modifie plus (décision du 20/12/2026) | `modules/identity/src/authorization.ts` |
| Personne ne donne plus que ce qu'il a, ni pour plus longtemps, ni ne change ses propres droits ; suspendre, réactiver ou révoquer un membre demande d'avoir toutes les permissions de ses rôles | `modules/identity/src/administration.ts` |
| Un droit se vérifie après le verrou du client : retiré au même moment, il ne sert plus | `lockTenant`, appelé par `administration.ts` et `modules/organization/src/nodes.ts` |
| Un client garde un administrateur actif, sans échéance, sur tout le client | Déclencheurs `iam.keep_tenant_admin` |
| Une attribution terminée, un accès révoqué ou une invitation annulée ou acceptée ne se rouvre pas | Déclencheurs `iam.refuse_change` |
| Un lot d'import se lit avec `import.read` et se modifie avec `import.manage`, sur son site ou, sans site, sur son entité juridique ; le registre des sources demande le droit sur tout le client | `modules/ingestion/src/batches.ts` |
| Une ligne n'est publiée qu'une fois par source, même par deux lots publiés au même moment ; un lot publié ou rejeté, une ligne publiée, exclue ou en double ne changent plus ; l'original et les cellules lues ne se modifient pas | `UNIQUE (tenant_id, source_id, key)` de `ingest.idempotency_ledger`, verrou de la source dans `publishBatch`, déclencheurs `ingest.guard_batch` et `ingest.guard_record`, droits par colonne |
| Un actif se lit avec `asset.read`, s'enregistre ou s'active avec `asset.manage`, sur son site ; un relevé de compteur demande `meter.record` sur le site de l'actif ; la liste des classes demande `asset.read` quelque part | `modules/assets/src/register.ts`, `readings.ts`, `classes.ts` |
| Un actif est rattaché à un site, a une classe qui fixe ses compteurs, un code interne et un identifiant actif (immatriculation, châssis, série) uniques chez le client ; un actif réformé ne change plus et ne reçoit plus de relevé | Contraintes, déclencheurs `assets.guard_asset` et `assets.stamp_reading` (verrou partagé sur l'actif), index uniques de `assets.asset_identifier`, clés composées de `assets.asset_meter` |
| Un relevé ne se modifie pas, ne date pas du futur, n'a qu'une valeur par instant ; une baisse ou un saut au-delà du plafond de la classe le met en quarantaine sans le perdre | Droits de `assets.meter_reading` (insertion seule), déclencheur `assets.stamp_reading` sous verrou du compteur, fonction `assets.reading_issue` |
| Un import d'actifs ou de relevés passe par les étapes et les droits de l'import, publie dans la même transaction que le lot, et ne vise que les actifs du périmètre du lot ; contrôler un registre d'actifs demande aussi `asset.manage` sur le site du lot | `modules/ingestion/src/batches.ts`, `modules/assets/src/import-registry.ts` |
| Une dépense se lit avec `expense.read` et s'écrit ou s'annule avec `expense.manage`, sur son lieu (le site de son actif, sinon le site ou l'entité nommé) ; un lot de dépenses demande en plus les droits d'import ; postes, prix attendu et délai se règlent avec `expense.manage` sur tout le client | `modules/assets/src/expenses.ts`, `expense-review.ts`, `expense-settings.ts`, `modules/ingestion/src/batches.ts` |
| Une dépense ne se modifie ni ne s'efface ; elle s'annule une fois, avec son motif et son auteur ; un salaire ne désigne ni actif ni fournisseur ; elle ne date pas du futur, son poste est ouvert et son lieu est celui de l'actif | Droits et déclencheur `assets.guard_expense` |
| Une fiche de contrat ou de chantier se lit avec `contract.read`, s'écrit avec `contract.manage` et se confirme avec `contract.confirm`, sur son lieu ; la déplacer demande le droit aux deux lieux. Un tiers se lit et se crée avec le droit quelque part, se corrige et se ferme avec le droit sur tout le client. Un lot de fiches demande en plus les droits d'import | `modules/commercial/src/contracts.ts`, `third-parties.ts`, `modules/ingestion/src/batches.ts` |
| Une fiche garde son code et son origine ; fermée, elle ne change plus ; seule une personne qui ne l'a ni écrite, ni importée la confirme, sur un document signé, et tout changement de contenu annule la confirmation ; un tiers a le rôle que le contrat lui donne | Droits et déclencheurs `commercial.guard_third_party`, `guard_contract`, `guard_contract_place` |
| Le nom d'un tiers, qui peut être une personne, n'entre ni au journal d'audit ni dans une preuve ; sa lecture et sa saisie s'inscrivent au carnet | Déclencheur `audit_row` (colonne masquée), `decision.contract_facts`, `recordProcessing` dans `modules/commercial` et, pour un fichier de tiers, `modules/ingestion/src/batches.ts` |
| Un dossier de contrat se lit et s'écrit avec les droits de dossier **et** `contract.read`, sur le lieu de la fiche | `modules/decision/src/places.ts` |
| Les jours d'arrêt se lisent avec `asset.read` sur le site ; leur coût avec `downtime_cost.read` sur le même site, sinon il est dit « non visible », jamais « sans coût » ; le coût d'une journée se règle avec `downtime_cost.manage`, sur tout le client pour une classe, sur son site pour un actif | `modules/maintenance/src/downtime-costs.ts`, `downtime-rates.ts` |
| Le coût d'une journée d'arrêt vise une classe ou un actif du client, jamais les deux ; il ne se modifie ni ne s'efface ; son auteur est l'acteur, jamais un accès support | Droits et déclencheur `maintenance.guard_downtime_rate` |
| Un indicateur se lit avec les permissions de ses données, dites par sa définition, sur le lieu de chaque ligne ; cité par un dossier, il se lit avec ces droits sur le lieu de toutes ses lignes, sinon il est masqué ; sa cible et son responsable se règlent avec `indicator.manage`, sur tout le client, jamais par un accès support | `modules/kpi/src/readings.ts`, `registry.ts`, `results.ts` ; déclencheur `kpi.guard_setting` |
| Un résultat figé et ses lignes ne se modifient ni ne s'effacent ; il a autant de lignes que son calcul en annonce ; son sujet, son lieu et ses lignes sont du même client | Droits, déclencheurs `kpi.guard_result`, `kpi.guard_line` et `kpi_result_lines`, clés composées |
| Un accès support dure 72 heures au plus | Contrainte de `iam.support_access_grant` |
| Inviter exige les mêmes droits que donner le rôle, sans échéance, à l'envoi puis à l'acceptation, sous le verrou du client | `modules/identity/src/invitations.ts` |
| Une invitation ne change ni un membre actif, ni un membre suspendu ; un membre révoqué revient sans ses anciens rôles, et ses autres invitations sont annulées | `iam.accept_invitation` |
| Un jeton sert une fois, pour un seul usage et une durée fixe ; la base n'en garde que l'empreinte | `iam.account_token`, `iam.invitation` et leurs fonctions |
| Changer ou récupérer son mot de passe ferme les autres sessions ; une suspension agit dès la requête suivante | `iam.change_password`, `iam.complete_recovery`, `iam.read_session` |
| Un rôle qui porte une permission marquée `privileged`, ou un accès support, n'ouvre le client qu'avec un second facteur vérifié dans la session ; sinon la session reste, sans client, et l'API répond `second_factor_required` | `iam.read_session`, colonne `iam.permission.privileged` |
| Avec un facteur actif, le mot de passe n'ouvre qu'une session en attente, 5 minutes, qui ne sert qu'à donner le code ; le code juste change le jeton | `iam.open_session`, `iam.verify_second_factor` |
| Un code TOTP ne sert qu'une fois (dernière période gardée) ; un code de secours aussi ; une seule période d'écart | `iam.spend_second_factor`, `modules/identity/src/second-factor.ts` |
| Le secret est chiffré hors de la base (AES-256-GCM, clé `SECOND_FACTOR_KEY`) et lié à la personne et à la version de la clé ; les codes de secours ne sont gardés qu'en empreinte | `modules/identity/src/second-factor.ts` |
| Activer ou retirer le facteur demande le mot de passe et un code, ferme les autres sessions et prévient par e-mail ; l'activation change aussi le jeton de la session ; la récupération par e-mail ne le retire pas | `iam.confirm_second_factor`, `iam.remove_second_factor`, `apps/api/src/second-factor.controller.ts` |
| Dix codes faux bloquent le code de ce compte un quart d'heure, depuis tout réseau | `apps/api/src/second-factor.controller.ts`, valeur dans `assumptions.ts` |
| Toute route demande une session, sauf la liste publique écrite dans l'essai | `apps/api/src/access.guard.ts` |
| Une écriture demande l'origine du site et du JSON | `apps/api/src/access.guard.ts` |
| Trop de tentatives, ou Valkey en panne : la route refuse. Une route publique compte par réseau, et par adresse depuis un même réseau, jamais par adresse seule : personne ne la ferme à une autre personne. Au-delà de la limite d'e-mails vers une adresse, la demande répond pareil et rien ne part | `apps/api/src/limits.ts`, valeurs dans `modules/identity/src/assumptions.ts` |
| Une demande d'inscription ou de récupération répond pareil que l'adresse ait un compte ou non ; une connexion fait le calcul d'Argon2 même pour une adresse inconnue | `apps/api/src/accounts.controller.ts` ; le worker seul le découvre ; `modules/identity/src/accounts.ts` |
| Un jeton n'est ni dans la file, ni dans un journal : le worker le crée au moment de l'envoi | `apps/workers/src/mail-job.ts` |
| Aucune boucle dans l'arbre | Le type du parent est vérifié par la clé étrangère de `org.org_node` |
| Toute modification d'une table sensible d'un client est inscrite, avec son acteur, sans les secrets | Déclencheur `ops.audit_row` (fonction de `nt_definer`) ; acteur posé par `withTenant`, vérifié par `ops.current_actor` (membre de ce client, ou accès support valide) |
| Seul `withTenant` pose le client et l'acteur de la transaction | Contrôle « Propriétaires » : `set_config`, `app.tenant_id` et `app.actor_*` refusés dans `modules/` et `apps/` |
| La consultation des membres et des invitations est inscrite au carnet (S-04) | `recordProcessing`, appelée par `modules/identity/src/members.ts` et `invitations.ts` |
| Journaux, carnet, journal des événements et réceptions : ni modification, ni suppression | Déclencheurs `append_only` ; aucun droit de l'application |
| Un événement n'existe qu'avec sa commande ; numéros sans trou ; chaîne vérifiable | `events.chain_event` (différé) ; `events.chain_faults` |
| Un événement n'a qu'un effet par consommateur, même livré deux fois | `events.consumer_receipt`, dans la transaction de l'effet (`apps/workers/src/events.ts`) |

## Limites connues

- **Ces règles sont dans le code, pas dans la base :** en SQL direct, `nt_app` peut rouvrir ou renommer un nœud terminé, réactiver un membre révoqué ou choisir `created_by`, chez son client seulement.
- **Déplacer un nœud change qui a des droits dessus.** Il faut `organization.manage` au départ et à l'arrivée. Aujourd'hui seul `TENANT_ADMIN` l'a ; un rôle qui l'aurait sans `role.assign` pourrait gagner des droits en déplaçant un nœud vers une région qu'il administre. À revoir avant de créer un tel rôle.
- **Une identité désactivée** n'entre plus, et ses invitations ne valent plus rien. Elle compte encore comme dernier administrateur : à régler avec l'écran qui désactivera une identité.
- **Le worker a aussi la connexion `nt_auth`**, pour créer les jetons d'inscription et de récupération au moment de l'envoi. Elle ouvre toutes les fonctions de connexion : un worker compromis lirait toutes les empreintes de mot de passe et pourrait prendre n'importe quel compte, en créant puis en utilisant un jeton de récupération.
- **Les limites de tentatives comptent l'adresse IP vue par l'API.** Derrière un serveur intermédiaire, toutes les personnes auraient la même : à régler avant la mise en ligne, en nommant ce serveur.
- **Les droits de l'import se vérifient sans le verrou du client** (décision du 21/12/2026, à confirmer par Redha) : relus à chaque étape, dans la transaction ; un droit retiré pendant une étape déjà commencée (dépôt, contrôle, publication) ne l'arrête pas, il compte dès l'étape suivante. Le verrou du client mettrait tous les imports d'un client en file.
- **Codes et identifiants d'actifs uniques sur tout le client** (décision du 21/12/2026, à confirmer par Redha et Akram) : une personne qui crée des actifs dans un site apprend, par le refus `asset_exists` ou `identifier_in_use`, qu'un code ou une plaque existe dans un autre site du même client. Jamais d'un autre client.
- **Les lignes expirées** (sessions, jetons, invitations) ne sont pas encore effacées.
- **Journal d'audit :** l'adresse IP n'est pas encore transmise (colonne vide) ; il couvre les tables des clients, pas les connexions (journal de sécurité à part, §30.6) ; sans chaîne d'empreintes ni rétention fixée. Il garde les données personnelles d'avant et d'après sans fin : la rétention et l'effacement (droit à l'oubli) sont à décider. Un superutilisateur, ou `nt_owner` qui possède les tables, peut désactiver un déclencheur.
- **L'acteur vérifié** est un membre de ce client (quel que soit son statut) ou un accès support valide : la base ne sait pas si le code a bien vérifié la session. Elle refuse un acteur d'un autre client, inventé ou à l'accès expiré. L'acceptation d'une invitation est inscrite comme `PLATFORM` (la personne n'est pas encore membre).
- **Carnet :** seules les consultations de membres et d'invitations sont inscrites ; les écritures sont dans le journal d'audit (question pour Akram).
- **Chaîne des événements :** vérifiable par `events.chain_faults`, mais sans point de contrôle hors de la base : un superutilisateur qui réécrit tout le journal et son compteur passerait.
- **Événement d'un client suspendu entre la publication et la livraison :** après le dernier essai, une lettre morte par consommateur qui l'attendait. Aucun outil ne republie encore une lettre morte (à faire avec l'exploitation).
- **Tâche bloquée dans Valkey** (worker arrêté pendant une livraison, au-delà des reprises de BullMQ) : l'événement reste publié sans livraison ni lettre morte. Aucune tâche périodique ne lance encore `events.chain_faults` ni ne compare l'outbox aux réceptions.
- **Le carnet** ne reçoit pas les communications (envoi d'e-mails) : seules les consultations y sont.
- **Valkey coupé juste après l'écriture** (fin de récupération, changement de mot de passe) : le changement est fait, mais l'e-mail qui prévient est perdu et la réponse est 503.
- **Sans limite par adresse seule**, une attaque depuis beaucoup de réseaux peut essayer plus de mots de passe sur un même compte (10 par réseau et par quart d'heure). Le second facteur la rend inutile pour les comptes qui l'ont activé.
- **Second facteur.** Une personne qui connaît le mot de passe peut bloquer le code de ce compte un quart d'heure (limite par compte, choisie contre les essais depuis beaucoup de réseaux). Personne ne peut encore remettre à zéro le facteur d'un autre : perdre le téléphone et les codes de secours bloque le compte (voie de secours O-16). Un module qui ajoute une permission doit dire si elle est privilégiée : par défaut, elle ne l'est pas. La clé `SECOND_FACTOR_KEY` n'a pas encore de rotation (la version est écrite dans chaque secret pour la permettre). La fonction `iam.verify_second_factor` croit le serveur sur la période du code : un serveur `nt_auth` compromis passerait le second facteur, comme il passerait déjà le mot de passe.
- **Derrière le relais `/api` de l'application web**, l'API voit l'adresse du serveur Next et non celle de la personne (`trustProxy` n'est pas activé) : les limites « par réseau » deviennent communes à tous. À trancher avec Redha avant la mise en service (activer `trustProxy` pour le seul relais, ou appeler l'API en direct).
- **Aucun plafond long sur les codes faux** : 10 essais par compte et par quart d'heure laissent environ 960 essais par jour. Un verrou progressif ou un e-mail après plusieurs échecs est à décider avec Redha (valeurs à marquer HYPOTHÈSE).
- **Durée de réponse** : seul l'écart grossier est vérifié (même calcul d'Argon2 pour une adresse connue ou inconnue), pas une mesure fine.
- **Le rafraîchissement de l'activité d'une session** se fait au plus une fois par minute (réglage technique de `iam.read_session`, pas un seuil métier).
- **Les durées et les limites de tentatives** sont des hypothèses à confirmer par Redha.
- **Un accès support** peut être donné à toute identité qui n'est pas membre : rien ne dit encore qui fait partie de l'équipe de support. Il peut être renouvelé sans limite de nombre, et durer plus longtemps que le rôle de celui qui l'a ouvert.

## Ajouter une permission

Une migration l'ajoute à `iam.permission` et aux rôles voulus, **dont `TENANT_ADMIN`** : il ne peut donner un rôle que s'il en a toutes les permissions. Elle s'ajoute aussi à la liste de `modules/identity/src/authorization.ts`. Son nom finit par `.read` si elle ne fait que lire, et seulement dans ce cas : une permission de lecture ouvre aussi les nœuds terminés. Un essai refuse un écart.
