# CLAUDE.md - modules/recipe

Processing-recipe persistence service. Owns the `recipe` Postgres database (recipe and folder tables) and
serves `/api/processing-recipes`. Content and its monotonic revision are loaded together; updates require
`expectedRevision`. See the [storage contract](../../docs/design/recipes/source-freshness.md#recipe-storage-contract).

## Database migrations

`migrations/001.do.schema.sql` creates the Postgres schema; recipe contents are `jsonb`.
Usernames are `citext`, and names sort with the ICU
`und-x-icu` collation (case-insensitive, accent-aware). `002.do.folders.sql` copies `project` into `folder` and
`recipe.project_id` into `recipe.folder_id`; the originals stay, no longer written, so the build before still runs
on the database, until a later migration drops them. The root is stored as NULL, never `''`.
`003.do.folder-removal.sql` clears placements that name no folder, adds `folder.removed` (the mark for a removed
folder), and defines `visible_folder_ids(owner)`, the one place that decides which folders the walk from the root
reaches through unmarked folders. `004.do.unique-folder-names.sql` gives each folder that repeats a sibling's name
the first free `<name> (n)` and adds a unique index on unremoved siblings' names (trimmed, lower case).
See [docs/database-migrations.md](../../docs/database-migrations.md) for startup.

Outside the tests, `src/folderTree.js` is the only JS file that names `visible_folder_ids`; statements apply the
rule through its conditions. A hidden recipe answers as absent (a load answers 404, to the GUI and to gee, and a
save answers `notFound`), a new recipe aimed at a hidden folder is saved at the root, and a hidden folder answers
not found.

Every folder and placement write runs in `withOwnerLock` (`src/folderTree.js`): one transaction that first takes a
per-owner advisory lock, so one owner's checks (cycle, sibling name, existing id) and writes never interleave. Recipe
content saves do not take it.

## Commands
- `npm test` — Node test runner (`node --test`)
- `sepal build recipe` / `sepal start recipe` / `sepal logs recipe -r`

## Routes (served without the `/api/processing-recipes` gateway prefix)
- `GET /healthcheck`
- `GET /` (list recipes) / `DELETE /` (remove, body `{folders: [{id, name, parentId}], recipes: [id] | [{id, folderId}]}` as last seen) / `GET /:id` (load) / `POST /:id` (save, gzip body) / `DELETE /:id` (remove)
- `GET /folder` / `POST /folder` (create) / `POST /folder/:id/update` (rename or move, `{name?, parentId?}` as `{from, to}`) / `POST /folder/:id/defaults`
- `POST /folder/:id` (move recipes, body `{recipes: [{id, folderId}]}` as last seen, `:id` `none` for the root) / `POST /restore` (body `{folders: [id], recipes: [id]}`)
- `DELETE /` marks the folders (their branches hide by the visibility rule) and removes the recipes in one transaction; it and `POST /restore` answer `{folders, recipes}` (the removal adds `removedIds`, naming only the recipes this call removed) and announce `folders` and `recipes`
- A new or renamed folder's name is trimmed, at most 255 characters and holds no `/` (else 400 `FOLDER_NAME_INVALID`); a visible sibling's name, ignoring case, answers 409 `FOLDER_NAME_TAKEN`. A removed folder holds no name, so a restore refuses with 409 `FOLDER_NAME_TAKEN` when a visible sibling took it meanwhile
- `/ws` (websocket, through the gateway as module `recipe`): sends `{changed: ['folders'|'recipes', ...]}` to a new subscription and, after each committed list write, to every tab of the owner; the GUI reloads the named lists
