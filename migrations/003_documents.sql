CREATE TABLE document_jobs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id bigint NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    note_id bigint REFERENCES notes ON DELETE CASCADE,
    base_time timestamptz,
    filename text NOT NULL,
    digest bytea NOT NULL,
    payload bytea CHECK (octet_length(payload) BETWEEN 1 AND 5242880),
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','ready','failed')),
    attempts integer NOT NULL DEFAULT 0,
    lease_until timestamptz,
    error text,
    CHECK (state='failed' OR payload IS NOT NULL),
    CHECK (state <> 'ready' OR note_id IS NOT NULL)
);
CREATE UNIQUE INDEX initial_upload ON document_jobs(workspace_id, digest)
    WHERE base_time IS NULL AND state <> 'failed';
CREATE UNIQUE INDEX replacement_upload ON document_jobs(note_id, base_time, digest)
    WHERE base_time IS NOT NULL AND state <> 'failed';
CREATE INDEX document_queue ON document_jobs(id) WHERE state IN ('queued','running');
CREATE INDEX document_owners ON document_jobs(note_id);

CREATE TABLE document_heads (
    note_id bigint PRIMARY KEY REFERENCES notes ON DELETE CASCADE,
    job_id bigint NOT NULL REFERENCES document_jobs ON DELETE CASCADE
);

CREATE VIEW library_items AS
SELECT n.*, j.filename
FROM notes n LEFT JOIN document_heads h ON h.note_id=n.id
LEFT JOIN document_jobs j ON j.id=h.job_id;

-- The live row is the current version. Snapshot the outgoing row before every
-- edit, file replacement or restore. Existing notes need no synthetic history.
CREATE TABLE note_versions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    note_id bigint NOT NULL REFERENCES notes ON DELETE CASCADE,
    title text NOT NULL,
    body text NOT NULL,
    tags text[] NOT NULL,
    source_url text,
    updated_at timestamptz NOT NULL,
    job_id bigint REFERENCES document_jobs ON DELETE CASCADE
);
CREATE INDEX note_history ON note_versions(note_id, id DESC);

CREATE FUNCTION snapshot_note() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    source_id bigint;
BEGIN
    SELECT job_id INTO source_id FROM document_heads WHERE note_id=OLD.id;
    IF source_id IS NOT NULL AND NEW.source_url IS NOT NULL THEN
        RAISE EXCEPTION 'Documents cannot become bookmarks';
    END IF;
    INSERT INTO note_versions(note_id,title,body,tags,source_url,updated_at,job_id)
    VALUES (OLD.id,OLD.title,OLD.body,OLD.tags,OLD.source_url,OLD.updated_at,source_id);
    RETURN NEW;
END
$$;
CREATE TRIGGER snapshot_before_update BEFORE UPDATE ON notes
    FOR EACH ROW EXECUTE FUNCTION snapshot_note();
