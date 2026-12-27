-- migrate:up

-- Mission 3.22, première partie : une limite du client atteinte se signale (docs/gate-0/08-regles-du-moteur.md, règles
-- acceptées par le porteur le 27/12/2026). Cinq règles entrent au catalogue, éteintes au départ comme les autres. Aucune
-- valeur n'est écrite ici : les limites sont celles que le client a données dans ses inspections (3.6) et dans le
-- carburant de chaque équipement (3.4). Une règle signale un fait à vérifier, jamais une cause ni une personne.

-- ————— Lire le carburant sans lire les dépenses —————

-- Les litres et la consommation servent à l'atelier pour repérer une panne. Les montants restent à qui lit les dépenses.
INSERT INTO iam.permission (code) VALUES ('fuel.read');
INSERT INTO iam.role_permission (role_code, permission_code)
SELECT role_code, 'fuel.read' FROM iam.role_permission WHERE permission_code = 'expense.read'
UNION ALL VALUES ('WORKSHOP_MANAGER', 'fuel.read');
UPDATE kpi.kpi_definition SET permissions = '{fuel.read}' WHERE code = 'FL-10';

-- ————— Les règles —————

INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position) VALUES
  -- La dernière mesure valable d'un point atteint la limite du client : freins, roues et pneus, puis tout autre point.
  ('P0-INS-02', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'CRITICAL', true, 10),
  ('P0-INS-03', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'CRITICAL', true, 11),
  ('P0-INS-04', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'HIGH', true, 12),
  -- Le cumul des litres à expliquer dépasse la limite que le client a donnée à l'équipement.
  ('P0-FUL-01', 'SPENDING', 'ENGINE', '{asset.read,fuel.read}', 'HIGH', true, 13),
  -- Un plein est plus grand que le réservoir de l'équipement ce jour-là.
  ('P0-FUL-02', 'SPENDING', 'ENGINE', '{asset.read,fuel.read}', 'MEDIUM', true, 14);
INSERT INTO decision.rule_version (rule_code, version, since) VALUES
  ('P0-INS-02', 1, '2026-12-27'), ('P0-INS-03', 1, '2026-12-27'), ('P0-INS-04', 1, '2026-12-27'),
  ('P0-FUL-01', 1, '2026-12-27'), ('P0-FUL-02', 1, '2026-12-27');

-- Ces règles lisent une limite réglée ailleurs que dans leur propre réglage : seul leur passage sait qu'il n'y en a aucune.
ALTER TABLE decision.rule_run ADD COLUMN awaiting boolean NOT NULL DEFAULT false;
GRANT INSERT (awaiting), UPDATE (awaiting) ON decision.rule_run TO nt_worker;

-- migrate:down
