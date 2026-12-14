-- Text arrays have a stable text representation. Keep the expression identical
-- in the index and search query, without adding fields to existing note rows.
CREATE FUNCTION library_vector(title text, tags text[], body text, source_url text)
RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT setweight(to_tsvector('english', title), 'A') ||
           setweight(to_tsvector('english', array_to_string(tags, ' ')), 'B') ||
           setweight(to_tsvector('english', body), 'C') ||
           setweight(to_tsvector('english', coalesce(source_url, '') || ' ' ||
               regexp_replace(coalesce(source_url, ''), '[^a-zA-Z0-9]+', ' ', 'g')), 'D')
$$;

CREATE INDEX notes_full_text ON notes USING gin (library_vector(title, tags, body, source_url));
