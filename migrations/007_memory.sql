-- Review dates belong to readers, even inside a shared workspace.
CREATE TABLE reviews (
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    note_id bigint NOT NULL REFERENCES notes ON DELETE CASCADE,
    review_on date NOT NULL,
    PRIMARY KEY (account_id, note_id)
);
CREATE INDEX reviews_by_note ON reviews(note_id);

-- Keep a receipt after deletion so a delayed retry cannot resurrect a note.
CREATE TABLE capture_receipts (
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    workspace_id bigint NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    request_id uuid NOT NULL,
    digest bytea NOT NULL,
    note_id bigint REFERENCES notes ON DELETE SET NULL,
    PRIMARY KEY (account_id, workspace_id, request_id)
);
CREATE INDEX receipt_note ON capture_receipts(note_id);

CREATE TABLE login_windows (
    bucket bytea PRIMARY KEY,
    started_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL
);
CREATE INDEX login_window_age ON login_windows(started_at);
