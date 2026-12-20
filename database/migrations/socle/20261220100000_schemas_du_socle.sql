-- migrate:up
-- Un schéma par propriétaire (docs/gate-0/01-schema-noyau.md, partie 1).
-- Les schémas des modules métier arrivent avec leur module.
CREATE SCHEMA iam;
CREATE SCHEMA org;
CREATE SCHEMA packs;
CREATE SCHEMA ingest;
CREATE SCHEMA events;
CREATE SCHEMA evidence;
CREATE SCHEMA ops;
CREATE SCHEMA privacy;

-- USAGE permet de nommer les objets d'un schéma, pas de les lire :
-- chaque table accorde ensuite ses propres droits.
GRANT USAGE ON SCHEMA iam, org, packs, ingest, events, evidence, ops, privacy TO nt_app, nt_worker;
GRANT USAGE ON SCHEMA iam TO nt_auth;
GRANT USAGE ON SCHEMA iam, events TO nt_definer;
GRANT USAGE ON SCHEMA packs TO nt_publisher;

-- Par défaut, PostgreSQL laisse tout le monde exécuter une nouvelle fonction.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- migrate:down
