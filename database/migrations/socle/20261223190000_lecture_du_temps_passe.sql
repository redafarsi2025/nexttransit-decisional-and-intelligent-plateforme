-- migrate:up
-- Le temps passé sur un ordre de travail, donnée personnelle, se lit par l'atelier seulement (décision du porteur du
-- 23/12/2026, docs/missions/2.4-ordre-de-travail.md). Une permission de lecture à part : elle reste valable sur un
-- site fermé, qui se lit encore, alors que les droits d'exécuter et de signer s'y arrêtent.
INSERT INTO iam.permission (code) VALUES ('work_order_labour.read');
-- HYPOTHÈSE jusqu'au premier client (O-07), comme les autres droits de l'ordre de travail.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'work_order_labour.read'),
  ('WORKSHOP_MANAGER', 'work_order_labour.read'),
  ('TECHNICIAN', 'work_order_labour.read');

-- migrate:down
