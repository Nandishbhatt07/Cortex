-- One ticket per item. Newer edits supersede in-flight work.
CREATE TABLE embedding_queue (
    note_id bigint PRIMARY KEY REFERENCES notes ON DELETE CASCADE,
    ticket bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    available_at timestamptz NOT NULL DEFAULT now()
);

-- Unit vectors remain readable with stock PostgreSQL and pgvector alike.
CREATE TABLE passages (
    note_id bigint NOT NULL REFERENCES notes ON DELETE CASCADE,
    position integer NOT NULL CHECK (position >= 0),
    content text NOT NULL,
    embedding real[] NOT NULL CHECK (cardinality(embedding) = 384),
    PRIMARY KEY (note_id, position)
);

CREATE FUNCTION queue_embeddings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM passages WHERE note_id=NEW.id;
    INSERT INTO embedding_queue (note_id) VALUES (NEW.id)
    ON CONFLICT (note_id) DO UPDATE SET ticket=DEFAULT, available_at=now();
    RETURN NEW;
END
$$;
CREATE TRIGGER refresh_embeddings AFTER INSERT OR UPDATE ON notes
    FOR EACH ROW EXECUTE FUNCTION queue_embeddings();

INSERT INTO embedding_queue(note_id) SELECT id FROM notes ORDER BY id;
