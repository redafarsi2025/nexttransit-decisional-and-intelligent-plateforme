-- migrate:up
ALTER TABLE assets.asset ADD COLUMN make text;
-- migrate:down
