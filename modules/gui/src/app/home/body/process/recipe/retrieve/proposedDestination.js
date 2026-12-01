import {toSafeString} from '~/string'

// The nearest folder, from the recipe's own upwards, with a remembered destination of this kind gives the base, and
// the folders below it keep their place under it. Without one, the folder path goes under the root.
export const proposedDestination = ({folders, folderId, defaultField, root, recipeName}) => {
    const {base = root, folderNames} = nearestDefault(folders || [], folderId, defaultField)
    return base
        ? [base, ...folderNames.map(toSafeString), recipeName].join('/')
        : undefined
}

// A missing parent ends the walk, as a folder already visited does.
const nearestDefault = (folders, folderId, defaultField) => {
    const byId = new Map(folders.map(folder => [folder.id, folder]))
    const visited = new Set()
    const folderNames = []
    for (let folder = byId.get(folderId); folder && !visited.has(folder.id); folder = byId.get(folder.parentId)) {
        if (folder[defaultField]) {
            return {base: folder[defaultField], folderNames}
        }
        visited.add(folder.id)
        folderNames.unshift(folder.name)
    }
    return {folderNames}
}
