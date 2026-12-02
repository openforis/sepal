import {
    allFoldersVisible, explainFolderMiss, FOLDER, isVisibleFolder, nameKey, RECIPE,
    rootOrId, siblingNameKeys, visibleFolderCondition, visiblePlacementCondition, withOwnerLock
} from './folderTree.js'

export class PlacementRepository {
    #db

    constructor(db) {
        this.#db = db
    }

    async removeRecipes(recipeIds, owner) {
        return await withOwnerLock(this.#db, owner, async connection => ({
            outcome: 'removed',
            removedIds: await removeRecipesByIds(connection, recipeIds, owner)
        }))
    }

    // A destination the owner cannot see is refused: the tree would show no recipe placed there.
    async moveRecipes({folderId, recipes, owner}) {
        const destination = rootOrId(folderId)
        return await this.#writeWhole(owner, async connection => {
            if (destination && !await isVisibleFolder(connection, destination, owner)) {
                throw new Refused({outcome: 'folderNotFound'})
            }
            await updateAsPlaced(connection, uniqueById(recipes), owner, {
                assignment: 'folder_id = $4', assignmentParams: [destination]
            })
            return {outcome: 'moved'}
        })
    }

    // Recipes come in one of two forms. Bare ids come from a tab that knows only which recipes to take: one already
    // removed or hidden is skipped and left out of removedIds, so an undo does not bring it back. Placements come
    // from a tab that saw where each recipe was: one that moved since refuses the whole request. The recipes go
    // first, so one selected with the folder that holds it is still visible where the tab saw it.
    async removeItems({owner, folders, recipes}) {
        return await this.#writeWhole(owner, async connection => {
            const removedIds = isBareIds(recipes)
                ? await removeRecipesByIds(connection, unique(recipes), owner)
                : await removeAsPlaced(connection, uniqueById(recipes), owner)
            await removeFolders(connection, uniqueById(folders), owner)
            return {outcome: 'removed', removedIds}
        })
    }

    // Folders are restored and checked before the recipes, so a recipe restored with the folder that holds it sees
    // that folder visible.
    async restoreItems({owner, folderIds, recipeIds}) {
        return await this.#writeWhole(owner, async connection => {
            await restoreFolders(connection, unique(folderIds), owner)
            await restoreRecipesByIds(connection, unique(recipeIds), owner)
            return {outcome: 'restored'}
        })
    }

    // A refusal is thrown rather than returned, so the transaction rolls back every write the request made before
    // it: a request applies whole or not at all.
    async #writeWhole(owner, write) {
        try {
            return await withOwnerLock(this.#db, owner, write)
        } catch (error) {
            if (error instanceof Refused) {
                return error.outcome
            } else if (error instanceof PlacementMissed) {
                return {outcome: 'placementChanged', recipeIds: await this.#changedPlacements(error.recipes, owner)}
            } else {
                throw error
            }
        }
    }

    // Read once the transaction has rolled back, so the recipes it did write are back where they were.
    async #changedPlacements(recipes, owner) {
        const {rows} = await this.#db.withConnection(connection =>
            connection.query(
                `SELECT id, folder_id FROM ${RECIPE}
                 WHERE id = ANY($1) AND username = $2 AND removed = FALSE
                     AND ${visiblePlacementCondition('folder_id', '$2')}`,
                [recipes.map(({id}) => id), owner]
            )
        )
        const stored = new Map(rows.map(row => [row.id, rootOrId(row.folder_id)]))
        return recipes
            .filter(({id, folderId}) => !stored.has(id) || stored.get(id) !== rootOrId(folderId))
            .map(({id}) => id)
    }
}

// A removed recipe is authoritatively absent, so advancing its unreadable revision would add no evidence.
// The removal names only the recipes it took: one another tab removed first fails the condition, once that
// removal commits, and is not counted. An undo restores those ids and must not bring that one back.
const removeRecipesByIds = async (connection, recipeIds, owner) => {
    if (!recipeIds.length) {
        return []
    }
    const {rows} = await connection.query(
        `UPDATE ${RECIPE} SET removed = TRUE
         WHERE id = ANY($1) AND username = $2 AND removed = FALSE AND ${visiblePlacementCondition('folder_id', '$2')}
         RETURNING id`,
        [recipeIds, owner]
    )
    return rows.map(({id}) => id)
}

const removeAsPlaced = async (connection, recipes, owner) => {
    await updateAsPlaced(connection, recipes, owner, {assignment: 'removed = TRUE'})
    return recipes.map(({id}) => id)
}

// Every recipe must still be where the writer saw it, or none is written. The assignment's parameters follow
// the three that place the recipes, so it numbers them from $4.
const updateAsPlaced = async (connection, recipes, owner, {assignment, assignmentParams = []}) => {
    const {rowCount} = await connection.query(
        `UPDATE ${RECIPE} SET ${assignment}
         FROM unnest($1::varchar[], $2::varchar[]) AS placed (id, folder_id)
         WHERE ${RECIPE}.id = placed.id AND ${RECIPE}.folder_id IS NOT DISTINCT FROM placed.folder_id
             AND ${RECIPE}.username = $3 AND ${RECIPE}.removed = FALSE
             AND ${visiblePlacementCondition(`${RECIPE}.folder_id`, '$3')}`,
        [
            recipes.map(({id}) => id),
            recipes.map(({folderId}) => rootOrId(folderId)),
            owner,
            ...assignmentParams
        ]
    )
    if (rowCount < recipes.length) {
        throw new PlacementMissed(recipes)
    }
}

// Only the folders are marked; their branches are hidden by the rule. One statement marks them all and reads the
// rule before any of its marks, so a folder selected with the folder above it still counts as visible. The rule
// is not read again for a row that waited on a concurrent removal, so only the row's own mark stops that
// removal from counting twice.
const removeFolders = async (connection, folders, owner) => {
    if (!folders.length) {
        return
    }
    const {rows} = await connection.query(
        `UPDATE ${FOLDER} SET removed = TRUE
         FROM unnest($1::varchar[], $2::varchar[], $3::varchar[]) AS seen (id, name, parent_id)
         WHERE ${FOLDER}.id = seen.id AND ${FOLDER}.username = $4 AND ${FOLDER}.name = seen.name
             AND ${FOLDER}.parent_id IS NOT DISTINCT FROM seen.parent_id AND ${FOLDER}.removed = FALSE
             AND ${visibleFolderCondition(`${FOLDER}.id`, '$4')}
         RETURNING ${FOLDER}.id`,
        [
            folders.map(({id}) => id),
            folders.map(({name}) => name),
            folders.map(({parentId}) => rootOrId(parentId)),
            owner
        ]
    )
    const removed = new Set(rows.map(({id}) => id))
    const missed = folders.find(({id}) => !removed.has(id))
    if (missed) {
        throw new Refused(await explainFolderMiss(connection, missed.id, owner))
    }
}

const restoreFolders = async (connection, folderIds, owner) => {
    if (!folderIds.length) {
        return
    }
    const {rows: restored} = await connection.query(
        `SELECT id, name, parent_id FROM ${FOLDER} WHERE id = ANY($1) AND username = $2 AND removed = TRUE`,
        [folderIds, owner]
    )
    if (restored.length < folderIds.length) {
        throw new Refused({outcome: 'notFound'})
    } else if (await anyNameTaken(connection, restored, owner)) {
        throw new Refused({outcome: 'nameTaken'})
    }
    await connection.query(
        `UPDATE ${FOLDER} SET removed = FALSE WHERE id = ANY($1) AND username = $2`, [folderIds, owner]
    )
    if (!await allFoldersVisible(connection, folderIds, owner)) {
        throw new Refused({outcome: 'parentNotFound'})
    }
}

// Checked before the folders are unmarked, as the unique index would fail the update itself. Two folders restored
// together may share a name.
const anyNameTaken = async (connection, restored, owner) => {
    const takenByParent = new Map()
    for (const {name, parent_id: parentId} of restored) {
        const taken = takenByParent.get(parentId) ?? await siblingNameKeys(connection, owner, parentId)
        if (taken.has(nameKey(name))) {
            return true
        }
        takenByParent.set(parentId, taken.add(nameKey(name)))
    }
    return false
}

// A recipe that is not removed is skipped; one whose folder stays hidden would come back invisible, so it refuses
// the request.
const restoreRecipesByIds = async (connection, recipeIds, owner) => {
    if (!recipeIds.length) {
        return
    }
    const {rows} = await connection.query(
        `UPDATE ${RECIPE} SET removed = FALSE WHERE id = ANY($1) AND username = $2 AND removed = TRUE
         RETURNING folder_id`,
        [recipeIds, owner]
    )
    const folderIds = rows.map(({folder_id: folderId}) => folderId).filter(folderId => folderId)
    if (!await allFoldersVisible(connection, folderIds, owner)) {
        throw new Refused({outcome: 'folderNotFound'})
    }
}

class Refused extends Error {
    constructor(outcome) {
        super(outcome.outcome)
        this.outcome = outcome
    }
}

class PlacementMissed extends Error {
    constructor(recipes) {
        super()
        this.recipes = recipes
    }
}

const isBareIds = recipes => recipes.every(recipe => typeof recipe === 'string')

const unique = ids => [...new Set(ids)]

const uniqueById = items => [...new Map(items.map(item => [item.id, item])).values()]
