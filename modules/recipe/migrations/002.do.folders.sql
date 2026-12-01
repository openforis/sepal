-- `project` and `recipe.project_id` stay, no longer written, so the build before this one still runs on this
-- database. A later migration drops them.
CREATE TABLE IF NOT EXISTS folder (
  id                       varchar(36)  NOT NULL,
  username                 citext       NOT NULL CHECK (char_length(username) <= 32),
  name                     varchar(255) NOT NULL,
  -- The root is NULL, never the empty string: "no folder" has one spelling, which the queries rely on.
  parent_id                varchar(36)  CHECK (parent_id <> ''),
  default_asset_folder     text,
  default_workspace_folder text,
  PRIMARY KEY (id)
);

CREATE INDEX folder_idx_folder_1 ON folder (username, name);
CREATE INDEX folder_idx_folder_2 ON folder (username, parent_id);

INSERT INTO folder (id, username, name, default_asset_folder, default_workspace_folder)
SELECT id, username, name, default_asset_folder, default_workspace_folder
FROM project;

ALTER TABLE recipe ADD COLUMN folder_id varchar(36) CHECK (folder_id <> '');

CREATE INDEX recipe_idx_recipe_4 ON recipe (username, folder_id);

-- A recipe reaches a folder only through one that exists and belongs to the same user. Everything else, the
-- empty string included, stays NULL and shows at the root.
UPDATE recipe
SET folder_id = folder.id
FROM folder
WHERE folder.id = recipe.project_id AND folder.username = recipe.username;
