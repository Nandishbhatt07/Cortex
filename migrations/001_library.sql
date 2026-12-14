CREATE TABLE accounts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username text UNIQUE NOT NULL,
    password_hash text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE workspaces (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX workspace_name ON workspaces (owner_id, lower(name));

CREATE TABLE notes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id bigint NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    body text NOT NULL CHECK (length(body) <= 100000),
    source_url text,
    tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 12),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_recent ON notes (workspace_id, updated_at DESC, id DESC);
