-- migrate:up
-- Journal d'audit sur les tables de l'import (1.6), arrivées après le journal (1.5).
-- Ni le fichier importé (`original`) ni le contenu des lignes (`raw`, `normalized`) ne sont copiés :
-- ils peuvent porter des données personnelles, et restent consultables dans l'import lui-même.
-- Les décisions (statut, exclusion et sa raison, avertissements acceptés, auteur) sont inscrites.
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON ingest.source_system
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON ingest.column_mapping
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON ingest.ingestion_batch
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('original');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON ingest.source_record
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('raw', 'normalized');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON ingest.idempotency_ledger
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
