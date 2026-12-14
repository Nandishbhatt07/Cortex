-- Ownership stays on workspaces. An invitation becomes a grant only on acceptance.
CREATE TABLE workspace_memberships (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id bigint NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('viewer','editor')),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
    accepted_at timestamptz,
    UNIQUE (workspace_id, account_id)
);
CREATE INDEX membership_inbox ON workspace_memberships(account_id,workspace_id);

-- Pre-migration jobs were all submitted by owners.
ALTER TABLE document_jobs ADD COLUMN submitted_by bigint REFERENCES accounts ON DELETE SET NULL;
CREATE INDEX member_pending_jobs ON document_jobs(workspace_id, submitted_by)
    WHERE state IN ('queued','running');
