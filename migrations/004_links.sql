-- Each endpoint must belong to the same workspace, even for direct SQL writes.
ALTER TABLE notes ADD CONSTRAINT notes_workspace_key UNIQUE (workspace_id, id);

CREATE TABLE item_links (
    workspace_id bigint NOT NULL,
    source_id bigint NOT NULL,
    target_id bigint NOT NULL,
    PRIMARY KEY (workspace_id, source_id, target_id),
    CHECK (source_id <> target_id),
    FOREIGN KEY (workspace_id, source_id) REFERENCES notes(workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, target_id) REFERENCES notes(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX item_backlinks ON item_links (workspace_id, target_id, source_id);
