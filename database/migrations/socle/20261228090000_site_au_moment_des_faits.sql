-- migrate:up
-- Chaque arrêt compte sur le site où il a eu lieu (décision du porteur, 27/12/2026 ; suite de la mission 3.7). Un
-- transfert ne déplace plus le passé d'un équipement. Rien n'est recopié : les séjours se lisent des arrivées confirmées.

-- Un séjour : l'équipement sur un site, de `starts_at` (`NULL` : depuis toujours) à `ends_at` (`NULL` : encore), exclu.
-- Les séjours d'un équipement se suivent sans trou ni chevauchement : en route, il reste compté sur son site de départ.
-- `left_by` : le transfert qui a terminé le séjour ; `NULL` : le site actuel.
-- La vue lit avec les droits de qui la lit : la RLS des tables borne au client.
CREATE VIEW assets.asset_stay WITH (security_invoker = true) AS
  SELECT a.tenant_id, a.id AS asset_id, NULL::uuid AS left_by, e.org_node_id,
    (SELECT max(m.arrived_at) FROM assets.asset_movement m WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id) AS starts_at,
    NULL::timestamptz AS ends_at
  FROM assets.asset a
  JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  UNION ALL
  SELECT m.tenant_id, m.asset_id, m.id, m.from_node_id,
    lag(m.arrived_at) OVER (PARTITION BY m.tenant_id, m.asset_id ORDER BY m.arrived_at, m.departed_at, m.id),
    m.arrived_at
  FROM assets.asset_movement m
  WHERE m.arrived_at IS NOT NULL;
GRANT SELECT ON assets.asset_stay TO nt_app, nt_worker;

-- Les trois formules changent de version : un résultat figé garde la sienne.
INSERT INTO kpi.kpi_version (kpi_code, version, since, assumption) VALUES
  ('FL-01', 3, '2026-12-27', 'O-03'),
  ('FL-02', 3, '2026-12-27', 'O-03'),
  ('FL-20', 2, '2026-12-27', 'O-03');

-- migrate:down
