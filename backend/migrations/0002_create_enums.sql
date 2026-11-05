-- Up Migration
CREATE TYPE role_type AS ENUM ('listener', 'artist', 'admin', 'moderator');
CREATE TYPE provider_type AS ENUM ('local', 'google');
CREATE TYPE subscription_status AS ENUM ('active', 'expired', 'cancelled');

-- Down Migration
DROP TYPE IF EXISTS subscription_status;
DROP TYPE IF EXISTS provider_type;
DROP TYPE IF EXISTS role_type;

