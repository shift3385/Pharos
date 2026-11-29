-- Progressive wait after failed sign-ins and recoveries (NC-4, ADR-0045
-- amendment C) and personal API tokens without expiry (NC-2, ADR-0052
-- amendment A). Additive and forward-only.
--
-- `auth_throttle` counts consecutive failures per flow (`scope`: login,
-- recover, reset) and per key: `acct:<sha256 of the normalized email>` or
-- `ip:<client address>`. The email is hashed, and an unknown email is
-- counted like a known one, so the table never tells which accounts exist.
-- A success deletes the row; a day without failures starts the count
-- again. The longest wait is 15 minutes. There is never a permanent lock (NIST SP 800-63B §5.2.2).
-- `account_recovery_attempts` (0021) is no longer written; it stays so an
-- older server still runs against this database.

CREATE TABLE IF NOT EXISTS auth_throttle (
    scope           text        NOT NULL,
    key             text        NOT NULL,
    failures        integer     NOT NULL DEFAULT 0,
    last_failure_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope, key)
);

-- A personal token may have no expiry («Sin caducidad»): NULL.
ALTER TABLE api_tokens ALTER COLUMN expires_at DROP NOT NULL;
-- Project tokens (CI) still always expire.
DO $$ BEGIN
  ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_project_expires
    CHECK (kind = 'personal' OR expires_at IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
