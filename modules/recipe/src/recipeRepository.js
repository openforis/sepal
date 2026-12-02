import {storedUsername} from '#sepal/username'

import {isVisibleFolder, NAME_ORDER, RECIPE, rootOrId, visiblePlacementCondition} from './folderTree.js'

const INITIAL_REVISION = 1

export class RecipeRepository {
    #db

    constructor(db) {
        this.#db = db
    }

    // The conditional update atomically enforces ownership, type, revision and deletion, so a writer whose
    // base revision has moved changes nothing. Folder placement belongs to moveRecipes and must not be
    // overwritten by a retried save. A new recipe whose folder the owner cannot see goes to the root, where the
    // tree shows it, rather than failing a save the user would lose.
    async saveRecipe({id, owner, folderId, name, type, typeVersion, content, expectedRevision}) {
        return await this.#db.withTransaction(async connection => {
            const now = new Date()
            if (expectedRevision == null) {
                const placement = rootOrId(folderId) && await isVisibleFolder(connection, folderId, owner)
                    ? folderId
                    : null
                // An existing id is left alone rather than raising a duplicate key: a failed statement would
                // abort the transaction before the rejection could be explained.
                const {rowCount} = await connection.query(
                    `INSERT INTO ${RECIPE}
                        (id, folder_id, name, type, type_version, username, contents, creation_time, update_time, revision)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                     ON CONFLICT (id) DO NOTHING`,
                    [id, placement, name, type, typeVersion, storedUsername(owner),
                        contentsColumn(content), now, now, INITIAL_REVISION]
                )
                if (rowCount) {
                    return {outcome: 'saved', revision: INITIAL_REVISION}
                } else {
                    return await explainRejection(connection, id, owner, type)
                }
            } else {
                const nextRevision = expectedRevision + 1
                const {rows: [named]} = await connection.query(`SELECT name FROM ${RECIPE} WHERE id = $1`, [id])
                const {rowCount} = await connection.query(
                    `UPDATE ${RECIPE}
                     SET type_version = $1, name = $2, contents = $3, update_time = $4, revision = $5
                     WHERE id = $6 AND username = $7 AND type = $8 AND revision = $9 AND removed = FALSE
                         AND ${visiblePlacementCondition('folder_id', '$7')}`,
                    [typeVersion, name, contentsColumn(content), now, nextRevision,
                        id, owner, type, expectedRevision]
                )
                if (rowCount) {
                    return {outcome: 'saved', revision: nextRevision, renamed: named?.name !== name}
                } else {
                    return await explainRejection(connection, id, owner, type)
                }
            }
        })
    }

    async findRecipe(id) {
        return await this.#db.withTransaction(async connection => {
            const {rows: [row]} = await connection.query(
                `SELECT username, folder_id, contents, revision
                 FROM ${RECIPE} WHERE id = $1 AND removed = FALSE`,
                [id]
            )
            return row && await isPlacedVisibly(connection, id, row.username)
                ? {owner: row.username, recipe: toRecipe(row)}
                : null
        })
    }

    // Summaries never select contents: a listing would otherwise load every stored document.
    async listRecipes(owner) {
        return await this.#db.withTransaction(async connection => {
            const {rows} = await connection.query(
                `SELECT id, folder_id, name, type, creation_time, update_time, revision
                 FROM ${RECIPE}
                 WHERE username = $1 AND removed = FALSE AND ${visiblePlacementCondition('folder_id', '$1')}
                 ORDER BY name COLLATE ${NAME_ORDER}, update_time DESC`,
                [owner]
            )
            return rows.map(toSummary)
        })
    }

    async findRecipesToMigrate(type, version) {
        return await this.#db.withTransaction(async connection => {
            const {rows} = await connection.query(
                `SELECT id, username, type_version, contents
                 FROM ${RECIPE} WHERE type = $1 AND type_version < $2 AND removed = FALSE ORDER BY creation_time`,
                [type, version]
            )
            return rows.map(row => ({
                id: row.id,
                owner: row.username,
                typeVersion: row.type_version,
                content: row.contents
            }))
        })
    }

    // A model migration has no expected revision to carry, so it advances the column in place. An unmatched
    // row is a failure, not a migration silently reported as done.
    async saveMigratedRecipe({id, owner, typeVersion, content}) {
        await this.#db.withTransaction(async connection => {
            const {rowCount} = await connection.query(
                `UPDATE ${RECIPE} SET type_version = $1, contents = $2, revision = revision + 1
                 WHERE id = $3 AND username = $4`,
                [typeVersion, contentsColumn(content), id, owner]
            )
            if (rowCount !== 1) {
                throw new Error(`Migrating recipe ${id} updated ${rowCount} rows`)
            }
        })
    }
}

// Placement and revision are column-owned, and a load injects them. Every write strips them from the
// document so no caller can leave a second copy behind, stale from the next move or save onward.
const contentsColumn = content => {
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
        throw new Error('A recipe must be a JSON object')
    }
    const stored = withoutLegacyPlacement(content)
    delete stored.revision
    delete stored.folderId
    return stored
}

// Which precondition failed is only knowable from the row. A foreign recipe is reported absent, so
// ownership is never disclosed across the port.
const explainRejection = async (connection, id, owner, type) => {
    const {rows: [row]} = await connection.query(
        `SELECT type, revision, removed, ${visiblePlacementCondition('folder_id', '$2')} AS visible
         FROM ${RECIPE} WHERE id = $1 AND username = $2`,
        [id, owner]
    )
    if (!row || row.removed || !row.visible) {
        return {outcome: 'notFound'}
    } else if (row.type !== type) {
        return {outcome: 'typeMismatch', currentRevision: row.revision}
    } else {
        return {outcome: 'conflict', currentRevision: row.revision}
    }
}

// The reader is not told who is asking, so the rule is applied for the recipe's own owner, as a parameter rather
// than a per-row call.
const isPlacedVisibly = async (connection, id, owner) => {
    const {rows} = await connection.query(
        `SELECT 1 FROM ${RECIPE} WHERE id = $1 AND ${visiblePlacementCondition('folder_id', '$2')}`, [id, owner]
    )
    return rows.length > 0
}

// The columns are authoritative for placement and revision, so they override whatever a document
// stored before they were stripped happens to carry.
const toRecipe = row => ({
    ...withoutLegacyPlacement(row.contents),
    folderId: row.folder_id,
    revision: row.revision
})

// Documents written before folders were named folders carry a projectId of their own, which no column
// overwrites any more.
const withoutLegacyPlacement = document => {
    const stored = {...document}
    delete stored.projectId
    return stored
}

const toSummary = row => ({
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    type: row.type,
    creationTime: row.creation_time,
    updateTime: row.update_time,
    revision: row.revision
})
