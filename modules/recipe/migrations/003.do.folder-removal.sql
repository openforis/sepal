-- Placements that name nothing show at the root, as they did before; clearing them keeps the visibility walk
-- and the placement queries agreeing about where an item is.
UPDATE recipe
SET folder_id = NULL
WHERE folder_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM folder WHERE folder.id = recipe.folder_id AND folder.username = recipe.username);

UPDATE folder
SET parent_id = NULL
WHERE parent_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM folder parent WHERE parent.id = folder.parent_id AND parent.username = folder.username);

-- Removing a folder marks only that folder; everything below it is hidden because the walk from the root stops there.
ALTER TABLE folder ADD COLUMN removed boolean NOT NULL DEFAULT FALSE;

-- A folder is visible when the walk from the root reaches it through unmarked folders. A cycle has no root, so it
-- is never reached; UNION (not UNION ALL) keeps the walk finite.
CREATE FUNCTION visible_folder_ids(owner citext) RETURNS TABLE (id varchar) LANGUAGE sql STABLE AS $$
    WITH RECURSIVE visible (id) AS (
        SELECT id FROM folder WHERE username = owner AND parent_id IS NULL AND NOT removed
      UNION
        SELECT child.id FROM folder child JOIN visible ON child.parent_id = visible.id
        WHERE child.username = owner AND NOT child.removed
    )
    SELECT id FROM visible
$$;
