import {storedUsername} from '#sepal/username'

import {
    currentOf, explainFolderMiss, findFolder, FOLDER, isVisibleFolder, NAME_ORDER, rootOrId, sameParent,
    siblingNameTaken, visibleFolderCondition, withOwnerLock
} from './folderTree.js'

export class FolderRepository {
    #db

    constructor(db) {
        this.#db = db
    }

    async listFolders(owner) {
        return await this.#db.withTransaction(async connection => {
            const {rows} = await connection.query(
                `SELECT id, name, username, parent_id, default_asset_folder, default_workspace_folder
                 FROM ${FOLDER} WHERE username = $1 AND ${visibleFolderCondition('id', '$1')}
                 ORDER BY name COLLATE ${NAME_ORDER}`,
                [owner]
            )
            return rows.map(toFolder)
        })
    }

    // An id that exists, for any owner, is never altered or claimed. A concurrent create of the same id that
    // passes the first check meets the primary key instead, and answers the same way.
    async createFolder({id, owner, name, parentId, defaultAssetFolder, defaultWorkspaceFolder}) {
        return await withOwnerLock(this.#db, owner, async connection => {
            const parent = rootOrId(parentId)
            const {rows: existing} = await connection.query(`SELECT 1 FROM ${FOLDER} WHERE id = $1`, [id])
            if (existing[0]) {
                return {outcome: 'exists'}
            } else if (parent && !await isVisibleFolder(connection, parent, owner)) {
                return {outcome: 'parentNotFound'}
            } else if (await siblingNameTaken(connection, owner, parent, name, id)) {
                return {outcome: 'nameTaken'}
            } else {
                const {rowCount} = await connection.query(
                    `INSERT INTO ${FOLDER}
                        (id, name, username, parent_id, default_asset_folder, default_workspace_folder)
                     VALUES ($1, $2, $3, $4, $5, $6)
                     ON CONFLICT (id) DO NOTHING`,
                    [id, name.trim(), storedUsername(owner), parent,
                        defaultAssetFolder ?? null, defaultWorkspaceFolder ?? null]
                )
                return {outcome: rowCount ? 'created' : 'exists'}
            }
        })
    }

    // Each given field carries the value the writer saw (`from`) and the one it wants (`to`). The write
    // applies only while the stored values still equal every `from`.
    async updateFolder({id, owner, name, parentId}) {
        return await withOwnerLock(this.#db, owner, async connection => {
            const stored = await findFolder(connection, id, owner)
            if (!stored) {
                return {outcome: 'notFound'}
            } else if ((name && stored.name !== name.from) || (parentId && !sameParent(stored.parent_id, parentId.from))) {
                return {outcome: 'changed', current: currentOf(stored)}
            } else {
                const refusal = await refuseUpdate(connection, {id, owner, name, parentId, stored})
                return refusal ?? await applyUpdate(connection, {id, owner, name, parentId})
            }
        })
    }

    async saveFolderDefaults({id, owner, defaultAssetFolder, defaultWorkspaceFolder}) {
        return await withOwnerLock(this.#db, owner, async connection => {
            const {rowCount} = await connection.query(
                `UPDATE ${FOLDER} SET default_asset_folder = $1, default_workspace_folder = $2
                 WHERE id = $3 AND username = $4 AND ${visibleFolderCondition('id', '$4')}`,
                [defaultAssetFolder ?? null, defaultWorkspaceFolder ?? null, id, owner]
            )
            return {outcome: rowCount ? 'saved' : 'notFound'}
        })
    }
}

const refuseUpdate = async (connection, {id, owner, name, parentId, stored}) => {
    const destination = parentId ? rootOrId(parentId.to) : rootOrId(stored.parent_id)
    if (parentId && destination && !await isVisibleFolder(connection, destination, owner)) {
        return {outcome: 'parentNotFound'}
    } else if (parentId && destination && await descendsFrom(connection, destination, id, owner)) {
        return {outcome: 'cycle'}
    } else if (await siblingNameTaken(connection, owner, destination, name ? name.to : stored.name, id)) {
        return {outcome: 'nameTaken'}
    } else {
        return null
    }
}

const applyUpdate = async (connection, {id, owner, name, parentId}) => {
    const params = [id, owner]
    const param = value => `$${params.push(value)}`
    const sets = []
    const conditions = ['id = $1', 'username = $2', 'removed = FALSE']
    if (name) {
        sets.push(`name = ${param(name.to)}`)
        conditions.push(`name = ${param(name.from)}`)
    }
    if (parentId) {
        sets.push(`parent_id = ${param(rootOrId(parentId.to))}`)
        conditions.push(`parent_id IS NOT DISTINCT FROM ${param(rootOrId(parentId.from))}`)
    }
    const {rowCount} = await connection.query(
        `UPDATE ${FOLDER} SET ${sets.join(', ')} WHERE ${conditions.join(' AND ')}`,
        params
    )
    return rowCount ? {outcome: 'updated'} : await explainFolderMiss(connection, id, owner)
}

// Walks from the proposed parent to the root looking for the folder being saved. Ids already seen end
// the walk: a stored chain that revisits one is broken, and stopping beats spinning on it.
const descendsFrom = async (connection, parentId, id, owner) => {
    const visited = new Set()
    let current = parentId
    while (current && !visited.has(current)) {
        if (current === id) {
            return true
        }
        visited.add(current)
        const {rows} = await connection.query(
            `SELECT parent_id FROM ${FOLDER} WHERE id = $1 AND username = $2`, [current, owner]
        )
        current = rows[0]?.parent_id ?? null
    }
    return false
}

const toFolder = row => ({
    id: row.id,
    name: row.name,
    username: row.username,
    parentId: row.parent_id ?? null,
    defaultAssetFolder: row.default_asset_folder ?? null,
    defaultWorkspaceFolder: row.default_workspace_folder ?? null
})
