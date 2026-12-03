-- Sibling folder names are unique, ignoring case and surrounding spaces, as the service compares them; a removed
-- folder holds no name. Projects had no such rule, so a name that repeats a sibling's takes the first free
-- "<name> (n)". With no creation time to go by, the name stays with the first in binary order of name, then id.
DO $$
DECLARE
    duplicate record;
    number integer;
    candidate text;
BEGIN
    FOR duplicate IN
        SELECT id, username, parent_id, name
        FROM (
            SELECT id, username, parent_id, name, row_number() OVER (
                PARTITION BY username, parent_id, lower(btrim(name) COLLATE "und-x-icu")
                ORDER BY btrim(name) COLLATE "C", id
            ) AS position
            FROM folder
            WHERE NOT removed
        ) ranked
        WHERE position > 1
        ORDER BY username, parent_id, btrim(name) COLLATE "C", id
    LOOP
        number := 2;
        LOOP
            -- Shortened so that the number still fits the column.
            candidate := rtrim(left(btrim(duplicate.name), 255 - length(' (' || number || ')'))) || ' (' || number || ')';
            EXIT WHEN NOT EXISTS (
                SELECT 1 FROM folder
                WHERE username = duplicate.username
                  AND parent_id IS NOT DISTINCT FROM duplicate.parent_id
                  AND NOT removed
                  AND lower(btrim(name) COLLATE "und-x-icu") = lower(candidate COLLATE "und-x-icu")
            );
            number := number + 1;
        END LOOP;
        UPDATE folder SET name = candidate WHERE id = duplicate.id;
    END LOOP;
END
$$;

CREATE UNIQUE INDEX folder_idx_folder_3 ON folder (username, parent_id, lower(btrim(name) COLLATE "und-x-icu"))
    NULLS NOT DISTINCT
    WHERE NOT removed;
