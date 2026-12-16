-- Match both stable browse orders. workspace_recent already covers date order.
CREATE INDEX workspace_title ON notes (workspace_id, lower(title), id);
CREATE INDEX note_tags ON notes USING gin(tags);

-- Preserve the original line number, even with repeated task names. A reader
-- checks the revision and re-reads the full note before changing that line.
CREATE TABLE open_tasks (
    note_id bigint NOT NULL REFERENCES notes ON DELETE CASCADE,
    line_no integer NOT NULL,
    label text NOT NULL,
    PRIMARY KEY (note_id, line_no)
);

CREATE FUNCTION task_lines(content text)
RETURNS TABLE(line_no integer, label text) LANGUAGE sql IMMUTABLE AS $$
    SELECT pos::integer, left(rtrim(substring(line FROM '^[ \t]*[-*] \[ \][ \t]+(\S.*)$')), 320)
    FROM regexp_split_to_table(content, '\r\n|\r|\n') WITH ORDINALITY AS lines(line, pos)
    WHERE line ~ '^[ \t]*[-*] \[ \][ \t]+\S'
$$;

CREATE FUNCTION refresh_open_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.body IS NOT DISTINCT FROM OLD.body AND NEW.source_url IS NOT DISTINCT FROM OLD.source_url THEN
            RETURN NEW;
        END IF;
        DELETE FROM open_tasks WHERE note_id=NEW.id;
    END IF;
    IF NEW.source_url IS NULL AND strpos(NEW.body, '[ ]') > 0 THEN
        INSERT INTO open_tasks SELECT NEW.id, t.* FROM task_lines(NEW.body) t;
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER project_tasks AFTER INSERT OR UPDATE OF body, source_url ON notes
    FOR EACH ROW EXECUTE FUNCTION refresh_open_tasks();

INSERT INTO open_tasks
SELECT n.id, t.* FROM notes n CROSS JOIN LATERAL task_lines(n.body) t
WHERE n.source_url IS NULL AND strpos(n.body, '[ ]') > 0;
