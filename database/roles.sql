-- Rôles de la base (docs/gate-0/01-schema-noyau.md, partie 1).
-- Lancé par un superutilisateur dans la base du produit, avant les migrations, et avant toute
-- restauration : une sauvegarde ne contient pas les rôles. Peut être relancé sans risque.
-- Aucun mot de passe ici : tools/db-init.ts les pose, ou l'exploitation en production.

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'nt_owner', 'nt_app', 'nt_worker', 'nt_auth', 'nt_definer', 'nt_publisher', 'nt_backup'
  ] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I', role_name);
    END IF;
  END LOOP;
END
$$;

ALTER ROLE nt_owner     LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE nt_app       LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE nt_worker    LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE nt_auth      LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE nt_publisher LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE nt_backup    LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
ALTER ROLE nt_definer   NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;

-- Lecture seule de tout, tables futures comprises.
GRANT pg_read_all_data TO nt_backup;

-- nt_owner peut donner une fonction étroite à nt_definer, sans hériter de ses droits.
GRANT nt_definer TO nt_owner WITH INHERIT FALSE, SET TRUE;

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO nt_owner', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO nt_app, nt_worker, nt_auth, nt_publisher, nt_backup',
    current_database()
  );
END
$$;

-- Par défaut, le schéma public appartient à un rôle prédéfini et tout le monde peut s'en servir.
ALTER SCHEMA public OWNER TO nt_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
