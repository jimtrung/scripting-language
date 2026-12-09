-- Up Migration
ALTER TABLE artists
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_artists_user_id ON artists(user_id);

-- Down Migration
DROP INDEX IF EXISTS idx_artists_user_id;
ALTER TABLE artists DROP COLUMN IF EXISTS user_id;
