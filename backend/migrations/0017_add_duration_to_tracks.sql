-- Up Migration
ALTER TABLE tracks ADD COLUMN duration INT NOT NULL DEFAULT 0;

-- Down Migration
ALTER TABLE tracks DROP COLUMN IF EXISTS duration;

