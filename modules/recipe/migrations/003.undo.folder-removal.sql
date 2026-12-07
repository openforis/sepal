DROP FUNCTION IF EXISTS visible_folder_ids(citext);
ALTER TABLE folder DROP COLUMN IF EXISTS removed;
