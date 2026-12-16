CREATE TABLE pins (
    account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
    note_id bigint NOT NULL REFERENCES notes ON DELETE CASCADE,
    PRIMARY KEY (account_id, note_id)
);
CREATE INDEX pins_item ON pins(note_id);
