// The server's rule, as the fakes of the recipe list's tests apply it to the rows they store: a folder is visible
// when it is not marked removed and the folders above it reach the root through visible folders only, and a recipe
// when it is not marked removed and its folder, if it has one, is visible. A list leaves out what is not visible.

export const visibleLists = ({folders, recipes}) => {
    const visibleIds = visibleFolderIds(folders)
    return {
        folders: folders.filter(({id}) => visibleIds.has(id)).map(listed),
        recipes: recipes
            .filter(({removed, folderId}) => !removed && (!folderId || visibleIds.has(folderId)))
            .map(listed)
    }
}

export const isVisibleFolder = (folders, folderId) =>
    visibleFolderIds(folders).has(folderId)

const visibleFolderIds = folders => {
    const reached = new Set()
    let level = folders.filter(({removed, parentId}) => !removed && !parentId)
    while (level.length) {
        level.forEach(({id}) => reached.add(id))
        level = folders.filter(({id, removed, parentId}) => !removed && reached.has(parentId) && !reached.has(id))
    }
    return reached
}

// A listed item does not say whether it is marked, and shares nothing with the row stored.
const listed = ({removed: _removed, ...item}) => structuredClone(item)
