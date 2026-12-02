import {storedUsername} from '#sepal/username'

export const RECIPE = 'recipe'
export const FOLDER = 'folder'
// The name column's limit, in characters as Postgres counts them.
export const MAX_FOLDER_NAME_CHARACTERS = 255
// Names sort as people read them: letters first, with case and accents only breaking ties.
export const NAME_ORDER = '"und-x-icu"'

// "No folder" is sent as NULL, '' or the word none; all three mean the root, which is stored as NULL.
export const rootOrId = id => !id || id === 'none' ? null : id

// One owner's folder and placement writes run one at a time, each in its own transaction: under READ COMMITTED,
// what one checked (a free name, an unused id, a parent outside the folder's branch) could otherwise change before
// it commits. Recipe content saves do not take it.
export const withOwnerLock = (db, owner, write) =>
    db.withTransaction(async connection => {
        await connection.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [`recipe_folders_${storedUsername(owner)}`]
        )
        return await write(connection)
    })

// The rule lives in visible_folder_ids; statements apply it only through these conditions. The subquery does not
// depend on the row, so Postgres walks the tree once per statement. ownerParam is the statement's owner placeholder,
// such as '$2', never a value.
export const visibleFolderCondition = (column, ownerParam) =>
    `${column} IN (SELECT id FROM visible_folder_ids(${ownerParam}))`

export const visiblePlacementCondition = (column, ownerParam) =>
    `(${column} IS NULL OR ${visibleFolderCondition(column, ownerParam)})`

export const findFolder = async (connection, id, owner) => {
    const {rows} = await connection.query(
        `SELECT name, parent_id FROM ${FOLDER}
         WHERE id = $1 AND username = $2 AND ${visibleFolderCondition('id', '$2')}`,
        [id, owner]
    )
    return rows[0]
}

export const currentOf = row => ({name: row.name, parentId: rootOrId(row.parent_id)})

export const sameParent = (stored, from) => rootOrId(stored) === rootOrId(from)

// Each statement reads the latest committed rows, so this sees the write that made the update miss. A folder the
// owner can no longer see is reported absent, never with its name or parent.
export const explainFolderMiss = async (connection, id, owner) => {
    const stored = await findFolder(connection, id, owner)
    return stored ? {outcome: 'changed', current: currentOf(stored)} : {outcome: 'notFound'}
}

export const allFoldersVisible = async (connection, ids, owner) => {
    const unique = [...new Set(ids)]
    if (!unique.length) {
        return true
    }
    const {rows: [{count}]} = await connection.query(
        `SELECT COUNT(*)::int AS count FROM ${FOLDER}
         WHERE id = ANY($1) AND username = $2 AND ${visibleFolderCondition('id', '$2')}`,
        [unique, owner]
    )
    return count === unique.length
}

export const isVisibleFolder = async (connection, id, owner) =>
    await allFoldersVisible(connection, [id], owner)

export const siblingNameTaken = async (connection, owner, parentId, name, exceptId = null) =>
    (await siblingNameKeys(connection, owner, parentId, [exceptId])).has(nameKey(name))

// Compared in JS, not by collation, which would also equate accented names. A removed folder holds no name: its
// siblings may take it.
export const siblingNameKeys = async (connection, owner, parentId, exceptIds = []) => {
    const {rows} = await connection.query(
        `SELECT id, name FROM ${FOLDER} WHERE username = $1 AND parent_id IS NOT DISTINCT FROM $2 AND NOT removed`,
        [owner, rootOrId(parentId)]
    )
    return new Set(rows.filter(row => !exceptIds.includes(row.id)).map(row => nameKey(row.name)))
}

export const nameKey = name => name.trim().toLowerCase()
