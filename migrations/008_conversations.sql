ALTER TABLE accounts ADD COLUMN recovery_digest bytea;

CREATE TABLE conversations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    workspace_id bigint NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('general','notes')),
    title text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversation_owner ON conversations(account_id,workspace_id,updated_at DESC);

CREATE TABLE conversation_turns (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id bigint NOT NULL REFERENCES conversations ON DELETE CASCADE,
    question text NOT NULL,
    answer text,
    sources jsonb NOT NULL DEFAULT '[]',
    inputs bigint[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX turns_recent ON conversation_turns(conversation_id,id DESC);
CREATE INDEX turns_inputs ON conversation_turns USING gin(inputs);

-- Invalidate even an uncited input. Past user questions remain their own writing.
CREATE FUNCTION invalidate_turns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE conversation_turns SET answer=NULL, sources='[]', inputs='{}'
    WHERE inputs @> ARRAY[OLD.id];
    RETURN NULL;
END;
$$;
CREATE TRIGGER invalidate_memory AFTER UPDATE OR DELETE ON notes
    FOR EACH ROW EXECUTE FUNCTION invalidate_turns();
