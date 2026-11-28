-- Invitations to a person (NC-11, NC-12; ADR-0042 §4, amendment 2026-11-28).
-- Forward-only.
--
-- An invitation can now name a registered account (`invitee_id`). Such an
-- invitation needs no code: only that account accepts or declines it, by id,
-- from its notification. So `token_hash` may be null, but an invitation has a
-- code, a person, or both (the older endpoint still makes a code and also
-- names the account whose e-mail the note gives).
-- `declined_at`: the invitee said no; like an accepted one, it cannot be used
-- again.

ALTER TABLE workspace_invitations ADD COLUMN IF NOT EXISTS invitee_id uuid REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE workspace_invitations ADD COLUMN IF NOT EXISTS declined_at timestamptz;
ALTER TABLE workspace_invitations ALTER COLUMN token_hash DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_invitations_code_or_invitee') THEN
    ALTER TABLE workspace_invitations
      ADD CONSTRAINT workspace_invitations_code_or_invitee CHECK (token_hash IS NOT NULL OR invitee_id IS NOT NULL);
  END IF;
END $$;

-- The open invitations of a person (one per workspace is kept: inviting again
-- replaces it).
CREATE INDEX IF NOT EXISTS workspace_invitations_invitee_idx
    ON workspace_invitations (invitee_id, workspace_id)
 WHERE invitee_id IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL;
