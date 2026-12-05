-- Vote Arena database schema (Cloudflare D1 / SQLite)
-- Voting policy:
--   * One free vote per verified voter in EACH category of a competition.
--   * Paid votes are a separate path; voters may purchase multiple votes without a
--     platform-imposed quantity cap. Every paid batch must have a unique verified
--     payment reference and must be recorded only by the trusted payment webhook.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))
);

CREATE TABLE IF NOT EXISTS competitions (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','scheduled','open','closed','published','archived')),
  starts_at TEXT,
  ends_at TEXT,
  results_published_at TEXT,
  created_by TEXT NOT NULL REFERENCES admins(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (competition_id, name),
  UNIQUE (id, competition_id)
);

CREATE TABLE IF NOT EXISTS contestants (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  biography TEXT NOT NULL DEFAULT '',
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id, competition_id) REFERENCES categories(id, competition_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS voters (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  email_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS votes (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL REFERENCES competitions(id),
  category_id TEXT NOT NULL,
  contestant_id TEXT NOT NULL REFERENCES contestants(id),
  voter_id TEXT NOT NULL REFERENCES voters(id),
  vote_type TEXT NOT NULL CHECK (vote_type IN ('free','paid')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  payment_reference TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id, competition_id) REFERENCES categories(id, competition_id),
  CHECK (
    (vote_type = 'free' AND quantity = 1 AND payment_reference IS NULL)
    OR
    (vote_type = 'paid' AND payment_reference IS NOT NULL)
  )
);

-- Exactly one free vote per voter/category/competition.
-- This does not limit paid vote batches: each batch has its own payment reference.
CREATE UNIQUE INDEX IF NOT EXISTS one_free_vote_per_voter_category
ON votes(voter_id, competition_id, category_id)
WHERE vote_type = 'free';

CREATE INDEX IF NOT EXISTS votes_by_contestant ON votes(contestant_id);
CREATE INDEX IF NOT EXISTS votes_by_competition_category ON votes(competition_id, category_id);
CREATE INDEX IF NOT EXISTS contestants_by_category_status ON contestants(category_id, status);

CREATE TABLE IF NOT EXISTS email_verification_codes (
  id TEXT PRIMARY KEY,
  voter_id TEXT NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL UNIQUE,
  payment_reference TEXT NOT NULL UNIQUE,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL CHECK (status IN ('pending','verified','failed')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id TEXT PRIMARY KEY,
  admin_id TEXT REFERENCES admins(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
