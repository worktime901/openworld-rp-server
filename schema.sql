-- PostgreSQL layout for the multi-server step (see Docs/UE_INTEGRATION_RU.md).
-- The MVP server runs on the JSON store (src/store.js) with the same shapes:
-- accounts 1:1 players, money moves always recorded in transactions.
--
-- Apply with:  psql "$DATABASE_URL" -f schema.sql

CREATE TABLE IF NOT EXISTS accounts (
    id            BIGSERIAL PRIMARY KEY,
    login         TEXT NOT NULL UNIQUE,          -- stored normalised (lowercase)
    password_hash TEXT NOT NULL,                 -- scrypt:<saltHex>:<hashHex>
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    banned        BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS players (
    id            BIGSERIAL PRIMARY KEY,
    account_id    BIGINT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    rp_name       TEXT NOT NULL,
    money         BIGINT NOT NULL DEFAULT 25000 CHECK (money >= 0),
    level         INT NOT NULL DEFAULT 1 CHECK (level >= 1),
    experience    INT NOT NULL DEFAULT 0 CHECK (experience >= 0),
    job           TEXT NOT NULL DEFAULT 'none'
                  CHECK (job IN ('none','taxi','police','medic','trucker')),
    role          TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player','admin')),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
    id              UUID PRIMARY KEY,
    type            TEXT NOT NULL CHECK (type IN ('transfer','award')),
    from_player_id  BIGINT REFERENCES players(id) ON DELETE SET NULL,
    to_player_id    BIGINT REFERENCES players(id) ON DELETE SET NULL,
    amount          BIGINT NOT NULL,
    from_balance_after BIGINT,
    to_balance_after   BIGINT,
    reason          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transactions_to ON transactions (to_player_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_from ON transactions (from_player_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_players_money ON players (money DESC);

CREATE TABLE IF NOT EXISTS chat_logs (
    id          UUID PRIMARY KEY,
    player_id   BIGINT REFERENCES players(id) ON DELETE SET NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('global','local','action','system','admin')),
    text        TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 250),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
