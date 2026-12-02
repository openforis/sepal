import {storedUsername} from '#sepal/username'

// In-memory stand-ins for the Postgres adapters, over one shared state. They model ordinary persistence for
// application tests, but not revision preconditions or concurrency; that evidence lives only in the
// real-Postgres suites.
export const fakeRepositories = () => {
    const state = new FakeStorage()
    return {
        recipeRepository: new FakeRecipeRepository(state),
        folderRepository: new FakeFolderRepository(state),
        placementRepository: new FakePlacementRepository(state)
    }
}

class FakeRecipeRepository {
    #state

    constructor(state) {
        this.#state = state
    }

    async saveRecipe({id, owner, folderId, name, type, typeVersion, content}) {
        const stored = this.#state.recipes.get(id)
        if (!stored) {
            const placement = this.#state.isVisibleFolder(folderId, storedUsername(owner)) ? folderId : null
            this.#state.recipes.set(id, {
                id, owner: storedUsername(owner), folderId: placement, name, type, typeVersion,
                content: persisted(content),
                revision: 1, removed: false,
                creationTime: new Date(0), updateTime: new Date(0)
            })
            return {outcome: 'saved', revision: 1}
        } else if (!this.#state.listedRecipe(id, storedUsername(owner))) {
            return {outcome: 'notFound'}
        } else {
            // Placement belongs to moveRecipes, so a save leaves folderId exactly as it found it.
            const revision = stored.revision + 1
            this.#state.recipes.set(id, {
                ...stored, name, typeVersion, content: persisted(content), revision
            })
            return {outcome: 'saved', revision, renamed: stored.name !== name}
        }
    }

    async findRecipe(id) {
        const stored = this.#state.notRemoved(id)
        return stored && this.#state.listedRecipe(id, stored.owner)
            ? {
                owner: stored.owner,
                recipe: {...clone(stored.content), folderId: stored.folderId, revision: stored.revision}
            }
            : null
    }

    async listRecipes(owner) {
        const visibleFolders = this.#state.visibleFolderIds(storedUsername(owner))
        return this.#state.ownedBy(owner)
            .filter(({folderId}) => folderId === null || visibleFolders.has(folderId))
            .map(({id, folderId, name, type, creationTime, updateTime, revision}) =>
                ({id, folderId, name, type, creationTime, updateTime, revision}))
    }

    async findRecipesToMigrate(type, version) {
        return [...this.#state.recipes.values()]
            .filter(stored => !stored.removed && stored.type === type && stored.typeVersion < version)
            .map(({id, owner, typeVersion, content}) => ({id, owner, typeVersion, content: clone(content)}))
    }

    async saveMigratedRecipe({id, owner, typeVersion, content}) {
        const stored = this.#state.recipes.get(id)
        if (!stored || stored.owner !== storedUsername(owner)) {
            throw new Error(`Migrating recipe ${id} updated 0 rows`)
        }
        this.#state.recipes.set(id, {
            ...stored, typeVersion,
            content: persisted(content),
            revision: stored.revision + 1
        })
    }
}

class FakeFolderRepository {
    #state

    constructor(state) {
        this.#state = state
    }

    async listFolders(owner) {
        const visibleFolders = this.#state.visibleFolderIds(storedUsername(owner))
        return [...this.#state.folders.values()]
            .filter(folder => visibleFolders.has(folder.id))
            .map(folder => ({...folder}))
    }

    async createFolder({id, owner, name, parentId, defaultAssetFolder = null, defaultWorkspaceFolder = null}) {
        const username = storedUsername(owner)
        const parent = rootOrId(parentId)
        if (this.#state.folders.has(id)) {
            return {outcome: 'exists'}
        } else if (parent && !this.#state.isVisibleFolder(parent, username)) {
            return {outcome: 'parentNotFound'}
        } else if (this.#state.nameTaken(username, parent, name, id)) {
            return {outcome: 'nameTaken'}
        } else {
            this.#state.folders.set(id, {id, username, name, parentId: parent, defaultAssetFolder, defaultWorkspaceFolder})
            return {outcome: 'created'}
        }
    }

    async updateFolder({id, owner, name, parentId}) {
        const username = storedUsername(owner)
        const stored = this.#state.visibleFolder(id, username)
        if (!stored) {
            return {outcome: 'notFound'}
        } else if (
            (name && name.from !== stored.name) ||
            (parentId && rootOrId(parentId.from) !== stored.parentId)
        ) {
            return {outcome: 'changed', current: {name: stored.name, parentId: stored.parentId}}
        }
        const newName = name ? name.to : stored.name
        const newParent = parentId ? rootOrId(parentId.to) : stored.parentId
        if (newParent && !this.#state.isVisibleFolder(newParent, username)) {
            return {outcome: 'parentNotFound'}
        } else if (newParent && this.#state.descendsFrom(newParent, id, username)) {
            return {outcome: 'cycle'}
        } else if (this.#state.nameTaken(username, newParent, newName, id)) {
            return {outcome: 'nameTaken'}
        } else {
            this.#state.folders.set(id, {...stored, name: newName, parentId: newParent})
            return {outcome: 'updated'}
        }
    }

    async saveFolderDefaults({id, owner, defaultAssetFolder, defaultWorkspaceFolder}) {
        const stored = this.#state.visibleFolder(id, storedUsername(owner))
        if (!stored) {
            return {outcome: 'notFound'}
        } else {
            this.#state.folders.set(id, {...stored, defaultAssetFolder, defaultWorkspaceFolder})
            return {outcome: 'saved'}
        }
    }
}

class FakePlacementRepository {
    #state

    constructor(state) {
        this.#state = state
    }

    async removeRecipes(recipeIds, owner) {
        const visibleFolders = this.#state.visibleFolderIds(storedUsername(owner))
        const removedIds = [...new Set(recipeIds)]
            .filter(id => this.#state.listedRecipe(id, storedUsername(owner), visibleFolders))
        removedIds.forEach(id => this.#state.updateOwned(id, owner, stored => ({...stored, removed: true})))
        return {outcome: 'removed', removedIds}
    }

    async moveRecipes({folderId, recipes, owner}) {
        const destination = rootOrId(folderId)
        if (destination && !this.#state.isVisibleFolder(destination, storedUsername(owner))) {
            return {outcome: 'folderNotFound'}
        }
        const changed = this.#state.placementChanged(recipes, owner)
        if (changed.length) {
            return {outcome: 'placementChanged', recipeIds: changed}
        } else {
            recipes.forEach(({id}) => this.#state.updateOwned(id, owner, stored => ({...stored, folderId: destination})))
            return {outcome: 'moved'}
        }
    }

    // Every check runs before any write, which stands in for the transaction rolling a refused request back.
    async removeItems({owner, folders, recipes}) {
        const username = storedUsername(owner)
        const visibleFolders = this.#state.visibleFolderIds(username)
        const listed = id => this.#state.listedRecipe(id, username, visibleFolders)
        const bareIds = recipes.every(recipe => typeof recipe === 'string')
        const moved = bareIds
            ? []
            : uniqueById(recipes).filter(({id, folderId}) => listed(id)?.folderId !== rootOrId(folderId))
        const folderRefusal = this.#folderRefusal(folders, username, visibleFolders)
        if (moved.length) {
            return {outcome: 'placementChanged', recipeIds: moved.map(({id}) => id)}
        } else if (folderRefusal) {
            return folderRefusal
        } else {
            const removedIds = bareIds ? unique(recipes).filter(id => listed(id)) : uniqueById(recipes).map(({id}) => id)
            removedIds.forEach(id => this.#state.recipes.set(id, {...this.#state.recipes.get(id), removed: true}))
            folders.forEach(({id}) => this.#state.removedFolders.add(id))
            return {outcome: 'removed', removedIds}
        }
    }

    // The rule is read before the request's own marks, as the single statement reads it; the miss is explained after
    // them, so a folder below another folder of the same request is absent, not changed.
    #folderRefusal(folders, username, visibleFolders) {
        const matches = seen => !removalRefusal(this.#state.folders.get(seen.id), seen, username, visibleFolders)
        const missed = folders.find(seen => !matches(seen))
        if (!missed) {
            return null
        }
        const marks = new Set([...this.#state.removedFolders, ...folders.filter(matches).map(({id}) => id)])
        return removalRefusal(
            this.#state.folders.get(missed.id), missed, username, this.#state.visibleFolderIds(username, marks)
        )
    }

    async restoreItems({owner, folderIds, recipeIds}) {
        const username = storedUsername(owner)
        const folders = unique(folderIds).map(id => this.#state.folders.get(id))
        const marks = new Set([...this.#state.removedFolders].filter(id => !folderIds.includes(id)))
        const visibleFolders = this.#state.visibleFolderIds(username, marks)
        const recipes = unique(recipeIds).map(id => this.#state.recipes.get(id))
            .filter(stored => stored?.removed && stored.owner === username)
        if (folders.some(folder => folder?.username !== username || !this.#state.removedFolders.has(folder.id))) {
            return {outcome: 'notFound'}
        } else if (folders.some(({id, name, parentId}) => this.#state.nameTaken(username, parentId, name, id, marks))) {
            return {outcome: 'nameTaken'}
        } else if (folders.some(folder => !visibleFolders.has(folder.id))) {
            return {outcome: 'parentNotFound'}
        } else if (recipes.some(({folderId}) => folderId !== null && !visibleFolders.has(folderId))) {
            return {outcome: 'folderNotFound'}
        } else {
            this.#state.removedFolders = marks
            recipes.forEach(stored => this.#state.recipes.set(stored.id, {...stored, removed: false}))
            return {outcome: 'restored'}
        }
    }
}

const removalRefusal = (stored, seen, username, visibleFolders) => {
    if (stored?.username !== username || !visibleFolders.has(stored.id)) {
        return {outcome: 'notFound'}
    } else if (stored.name !== seen.name || stored.parentId !== rootOrId(seen.parentId)) {
        return {outcome: 'changed', current: {name: stored.name, parentId: stored.parentId}}
    } else {
        return null
    }
}

class FakeStorage {
    recipes = new Map()
    folders = new Map()
    removedFolders = new Set()

    nameTaken(username, parentId, name, exceptId, marks = this.removedFolders) {
        const key = nameKey(name)
        return [...this.folders.values()].some(folder =>
            folder.username === username && folder.id !== exceptId && !marks.has(folder.id) &&
            folder.parentId === parentId && nameKey(folder.name) === key)
    }

    // The rule of visible_folder_ids: the folders the walk from the root reaches through unmarked folders.
    visibleFolderIds(username, marks = this.removedFolders) {
        const unmarked = [...this.folders.values()]
            .filter(folder => folder.username === username && !marks.has(folder.id))
        const visible = new Set()
        let reached = unmarked.filter(folder => folder.parentId === null)
        while (reached.length) {
            reached.forEach(folder => visible.add(folder.id))
            reached = unmarked.filter(folder => visible.has(folder.parentId) && !visible.has(folder.id))
        }
        return visible
    }

    listedRecipe(id, username, visibleFolders = this.visibleFolderIds(username)) {
        const stored = this.notRemoved(id)
        return stored?.owner === username && (stored.folderId === null || visibleFolders.has(stored.folderId))
            ? stored
            : null
    }

    placementChanged(recipes, owner) {
        const username = storedUsername(owner)
        const visibleFolders = this.visibleFolderIds(username)
        return [...new Map(recipes.map(recipe => [recipe.id, recipe])).values()]
            .filter(({id, folderId}) => {
                const stored = this.listedRecipe(id, username, visibleFolders)
                return !stored || stored.folderId !== rootOrId(folderId)
            })
            .map(({id}) => id)
    }

    isVisibleFolder(id, username) {
        return this.visibleFolderIds(username).has(id)
    }

    // The folder as its owner sees it: absent when it is not theirs or the rule hides it.
    visibleFolder(id, username) {
        const stored = this.folders.get(id)
        return stored?.username === username && this.isVisibleFolder(id, username) ? stored : null
    }

    descendsFrom(parentId, id, username) {
        const visited = new Set()
        let current = parentId
        while (current && !visited.has(current)) {
            if (current === id) {
                return true
            }
            visited.add(current)
            const stored = this.folders.get(current)
            current = stored?.username === username ? stored.parentId : null
        }
        return false
    }

    notRemoved(id) {
        const stored = this.recipes.get(id)
        return stored && !stored.removed ? stored : null
    }

    ownedBy(owner) {
        return [...this.recipes.values()].filter(stored => stored.owner === storedUsername(owner) && !stored.removed)
    }

    updateOwned(id, owner, update) {
        const stored = this.notRemoved(id)
        if (stored && stored.owner === storedUsername(owner)) {
            this.recipes.set(id, update(stored))
        }
    }
}

const rootOrId = id => !id || id === 'none' ? null : id

const unique = ids => [...new Set(ids)]

const uniqueById = items => [...new Map(items.map(item => [item.id, item])).values()]

const nameKey = name => name.trim().toLowerCase()

// Stored documents are cloned in and out, so a caller holding a loaded recipe cannot reach back into
// storage through a nested object and change it without saving.
const persisted = content => {
    const stored = clone(content)
    delete stored.revision
    delete stored.folderId
    delete stored.projectId
    return stored
}

// Through JSON, as the column is: whatever jsonb storage would drop or reshape is dropped here too.
const clone = content => JSON.parse(JSON.stringify(content))
