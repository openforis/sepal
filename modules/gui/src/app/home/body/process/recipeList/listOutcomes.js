import {at, branchOf, childFolders, folderNameKey, isSelfOrDescendant, ROOT} from './recipeTree'

// What the lists this tab holds, {folders, recipes}, would be after a list write, or null where the server would
// refuse that write: an item is not where the write expects it, or the write would break a rule of the tree. The
// server also checks what these lists do not hold, such as the removed recipes of a folder, so a write that passes
// here can still be refused.

// moves are {id, from, to}: the folder each recipe is expected in, and the one it goes to.
export const recipesMoved = ({folders, recipes}, moves) => {
    const destinations = new Map(moves.map(({id, to}) => [id, at(to)]))
    return moves.every(({id, from, to}) => isRecipeIn(recipes, id, from) && isFolder(folders, to))
        ? {folders, recipes: recipes.map(recipe =>
            destinations.has(recipe.id) ? {...recipe, folderId: destinations.get(recipe.id)} : recipe
        )}
        : null
}

// folders are {id, name, parentId} and recipes {id, folderId}, each where the removal expects it. A folder goes
// with everything below it, whatever that is now.
export const itemsRemoved = ({folders, recipes}, removed) => {
    if (!removed.folders.every(folder => isFolderAt(folders, folder))
        || !removed.recipes.every(({id, folderId}) => isRecipeIn(recipes, id, folderId))) {
        return null
    }
    const branch = branchOf(folders, recipes, removed.folders.map(({id}) => id))
    const folderIds = idSet(removed.folders, branch.folders)
    const recipeIds = idSet(removed.recipes, branch.recipes)
    return {
        folders: folders.filter(({id}) => !folderIds.has(id)),
        recipes: recipes.filter(({id}) => !recipeIds.has(id))
    }
}

// The folders come back with the branch the lists showed below them, and each recipe into its folder. A branch
// item the lists hold already is left where they show it: it left the branch before the removal applied.
export const itemsRestored = ({folders, recipes}, restored) => {
    const withFolders = [...folders, ...restored.folders]
    if (restored.folders.some(({id}) => folderOf(folders, id))
        || restored.recipes.some(({id}) => recipeOf(recipes, id))
        || !restored.folders.every(({parentId, name}) =>
            isFolder(withFolders, parentId) && !isNameTaken(folders, parentId, name)
        )) {
        return null
    }
    const withBranch = [...withFolders, ...unlisted(withFolders, restored.branch.folders)]
    if (!restored.recipes.every(({folderId}) => isFolder(withBranch, folderId))) {
        return null
    }
    return {
        folders: withBranch,
        recipes: [
            ...recipes,
            ...unlisted(recipes, restored.branch.recipes),
            ...restored.recipes.map(({id, folderId}) => ({id, folderId: at(folderId)}))
        ]
    }
}

// The expected name compares exactly, as the server's does: a change of case alone is a change.
export const folderRenamed = ({folders, recipes}, {id, from, to}) => {
    const folder = folderOf(folders, id)
    return folder
        && folder.name === from
        && !isNameTaken(folders, folder.parentId, to, id)
        ? {folders: withFolder(folders, {...folder, name: to}), recipes}
        : null
}

export const folderMoved = ({folders, recipes}, {id, from, to}) => {
    const folder = folderOf(folders, id)
    return folder
        && at(folder.parentId) === at(from)
        && isFolder(folders, to)
        && !isSelfOrDescendant(folders, to, id)
        && !isNameTaken(folders, to, folder.name, id)
        ? {folders: withFolder(folders, {...folder, parentId: at(to)}), recipes}
        : null
}

const folderOf = (folders, folderId) =>
    folders.find(({id}) => id === folderId)

const recipeOf = (recipes, recipeId) =>
    recipes.find(({id}) => id === recipeId)

// The root is always there to hold a recipe or a folder.
const isFolder = (folders, folderId) =>
    at(folderId) === ROOT || !!folderOf(folders, folderId)

// The expected name compares exactly, as in a rename.
const isFolderAt = (folders, {id, name, parentId}) => {
    const folder = folderOf(folders, id)
    return !!folder && folder.name === name && at(folder.parentId) === at(parentId)
}

const isRecipeIn = (recipes, recipeId, folderId) => {
    const recipe = recipeOf(recipes, recipeId)
    return !!recipe && at(recipe.folderId) === at(folderId)
}

const isNameTaken = (folders, parentId, name, exceptId) =>
    childFolders(folders, parentId)
        .some(sibling => sibling.id !== exceptId && folderNameKey(sibling.name) === folderNameKey(name))

const idSet = (...lists) =>
    new Set(lists.flat().map(({id}) => id))

const unlisted = (listed, items) =>
    items.filter(({id}) => !listed.some(item => item.id === id))

const withFolder = (folders, changed) =>
    folders.map(folder => folder.id === changed.id ? changed : folder)
