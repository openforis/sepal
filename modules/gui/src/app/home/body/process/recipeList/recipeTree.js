import _ from 'lodash'

import {escapeRegExp, simplifyString, splitString} from '~/string'

import {PATH_SEPARATOR, ROOT_LABEL} from './recipeListConstants'

// A folder with no parent, and a recipe with no folder, both live here.
export const ROOT = null

const byName = folder => folder.name.toUpperCase()

// Stored ids say "no parent" as an empty string as often as null, so falsiness, not nullishness, is
// what puts something at the root.
export const at = folderId => folderId || ROOT

export const childFolders = (folders, folderId) =>
    _.sortBy(folders.filter(folder => at(folder.parentId) === at(folderId)), byName)

export const parentFolderId = (folders, folderId) =>
    at(folders.find(({id}) => id === folderId)?.parentId)

export const folderRecipes = (recipes, folderId) =>
    recipes.filter(recipe => at(recipe.folderId) === at(folderId))

// A recipe whose folder is not among the folders is hidden by the server's rule, which hides what sits in or
// below a removed folder; the root stands in for a folder that cannot be placed. Folders that have not
// loaded yet show nothing missing, so while they are undefined every recipe stays where it says it is.
export const placedFolderId = (folders, folderId) =>
    folders && isLost(folderIds(folders), folderId) ? ROOT : at(folderId)

// The recipes the folders place. A recipe whose folder is not listed is left out, and the recipes keep their
// identity when none is.
export const placedRecipes = (folders, recipes) => {
    if (!folders || !recipes) {
        return recipes
    }
    const known = folderIds(folders)
    const placed = recipes.filter(({folderId}) => !isLost(known, folderId))
    return placed.length === recipes.length ? recipes : placed
}

const folderIds = folders => new Set(folders.map(({id}) => id))

const isLost = (knownFolderIds, folderId) => !!at(folderId) && !knownFolderIds.has(folderId)

// Ids already seen end the walk: a parent chain that revisits one is broken, and a path is worth more
// than a hang.
export const folderPath = (folders, folderId) => {
    const byId = new Map(folders.map(folder => [folder.id, folder]))
    const path = []
    const visited = new Set()
    let current = folderId
    while (current && !visited.has(current)) {
        visited.add(current)
        const folder = byId.get(current)
        if (!folder) {
            return []
        }
        path.unshift({id: folder.id, name: folder.name})
        current = folder.parentId
    }
    return path
}

// Read from `fromFolderId` rather than the root, so a search result names where it sits relative to
// the folder being searched. Callers that want the absolute path leave `fromFolderId` at the root.
export const folderPathLabel = (folders, folderId, fromFolderId = ROOT) =>
    folderNamesBelow(folders, folderId, fromFolderId).join(PATH_SEPARATOR)

const folderNamesBelow = (folders, folderId, fromFolderId) =>
    folderPath(folders, folderId)
        .slice(folderPath(folders, fromFolderId).length)
        .map(({name}) => name)

// Where a folder is, or what is in it, from the root: "/" alone, "/Kenya", "/Kenya/2024/mosaic". It is shown as
// it is copied, so it can be pasted where a path is expected.
export const locationPath = (folders = [], folderId, ...names) =>
    ROOT_LABEL + [...folderNamesBelow(folders, folderId, ROOT), ...names].join(PATH_SEPARATOR)

export const folderCounts = (folders, recipes, folderId) => ({
    folders: childFolders(folders, folderId).length,
    recipes: folderRecipes(recipes, folderId).length
})

export const isSelfOrDescendant = (folders, candidateId, folderId) =>
    !!candidateId && folderPath(folders, candidateId).some(({id}) => id === folderId)

// Everything below the given folders at any depth, not the folders themselves. A folder already reached ends
// the walk, so a parent chain that loops does not hang it.
export const branchOf = (folders, recipes, folderIds) => {
    const reached = new Set(folderIds)
    const below = []
    let level = [...reached]
    while (level.length) {
        const children = level
            .flatMap(folderId => childFolders(folders, folderId))
            .filter(({id}) => !reached.has(id))
        children.forEach(({id}) => reached.add(id))
        below.push(...children)
        level = children.map(({id}) => id)
    }
    return {
        folders: below,
        recipes: [...reached].flatMap(folderId => folderRecipes(recipes, folderId))
    }
}

export const branchCounts = (folders, recipes, folderId) => {
    const branch = branchOf(folders, recipes, [folderId])
    return {folders: branch.folders.length, recipes: branch.recipes.length}
}

// The selected items that no other selected folder holds, at any depth. `items` are what asDragged gives, and
// keep their order.
export const topMostItems = (folders, items) => {
    const selected = items.filter(({kind}) => kind === 'folder').map(({id}) => id)
    return items.filter(item =>
        !selected.some(folderId => isSelfOrDescendant(folders, item.folderId, folderId))
    )
}

// Where a tab goes when its folder leaves the list: the deepest ancestor, by the folders as they were, that
// the list still has.
export const nearestListedFolderId = (previousFolders, folders, folderId) => {
    const listed = folderIds(folders)
    if (listed.has(folderId)) {
        return folderId
    }
    const ancestors = folderPath(previousFolders, folderId).map(({id}) => id).reverse()
    return ancestors.find(id => listed.has(id)) ?? ROOT
}

// What a drag of a navigator row carries: {kind, id, folderId}, where folderId is the folder holding it —
// for a folder, its parent. A folder carries itself as well, for the move to update.
export const asDragged = item => item.kind === 'folder'
    ? {kind: 'folder', id: item.folder.id, folderId: item.folder.parentId, folder: item.folder}
    : {kind: 'recipe', id: item.recipe.id, folderId: item.recipe.folderId}

// A move has to change something, and a folder can go neither into itself nor below itself. `dragged`
// is what asDragged gives.
export const canDropInto = ({folders, dragged, targetFolderId}) =>
    at(dragged.folderId) !== at(targetFolderId)
        && !(dragged.kind === 'folder' && isSelfOrDescendant(folders, targetFolderId, dragged.id))

// What makes two folder names the same: case, and spaces around them, tell nothing apart.
export const folderNameKey = name => name.trim().toLowerCase()

// Two folders of one name cannot sit side by side: nothing would tell them apart. A folder whose name the
// destination already holds, or one moving with it has just claimed there, stays where it is. Returns
// [movable, clashing].
export const splitByNameClash = ({folders, moving, targetFolderId}) => {
    const movingIds = moving.map(({id}) => id)
    const taken = new Set(
        childFolders(folders, targetFolderId)
            .filter(({id}) => !movingIds.includes(id))
            .map(({name}) => folderNameKey(name))
    )
    return _.partition(moving, ({name}) => {
        const key = folderNameKey(name)
        if (taken.has(key)) {
            return false
        }
        taken.add(key)
        return true
    })
}

const searchable = value =>
    simplifyString(value ?? '', {removeNonAlphanumeric: false}).replace(NOT_SEARCHED, '').trim()

const NOT_SEARCHED = /[^\p{L}\p{N}\s]/gu

const matchesEvery = (matchers, values) =>
    matchers.every(matcher => values.some(value => matcher.test(searchable(value))))

// The root holds everything, and folderPath never yields the root itself, so it cannot answer this.
const within = (folders, candidateId, folderId) =>
    at(folderId) === ROOT || isSelfOrDescendant(folders, candidateId, folderId)

// A search reaches down from the folder you are standing in, never sideways or up: matching is over
// each candidate's name and the names in its path below that folder, each on its own, as a path has no
// spaces to keep two names apart. The folder itself is not a result — you are already in it.
export const searchTree = ({folders, recipes, filterValues, folderId = ROOT}) => {
    const matchers = filterValues.map(value => RegExp(value, 'iu'))
    return {
        folders: _.sortBy(
            folders.filter(folder =>
                at(folder.id) !== at(folderId)
                && within(folders, folder.id, folderId)
                && matchesEvery(matchers, [folder.name])
            ),
            byName
        ),
        recipes: recipes.filter(recipe =>
            within(folders, recipe.folderId, folderId)
            && matchesEvery(matchers, [recipe.name, ...folderNamesBelow(folders, recipe.folderId, folderId)])
        )
    }
}

export const searchFolderId = (filterValue, folderId) =>
    filterValue?.trimStart().startsWith(PATH_SEPARATOR) && searchValues(filterValue).length ? ROOT : folderId

// What a search box holds, as the separate words searchTree and searchHighlight look for. A separator parts words
// as a space does, so a pasted path looks for its names; simplifying would otherwise join them into one word.
export const searchValues = filterValue =>
    splitString(searchable(filterValue?.replaceAll(PATH_SEPARATOR, ' ')))

// The words have lost what simplifying removes, such as the underscore in "DRAWN_POLYGONS", while the text shown keeps
// it, so each letter may be followed by such characters; never by a separator, where a search does not match across.
// Longer words go first: an alternation takes the first that matches, so "PYEO" would cut "PYEO_ERROR" short.
export const searchHighlight = filterValues =>
    filterValues.length
        ? new RegExp(`(?:${_.orderBy(filterValues, 'length', 'desc').map(highlightPattern).join('|')})`, 'iu')
        : ''

const highlightPattern = word =>
    [...word].map(escapeRegExp).join(`[^\\p{L}\\p{N}\\s${escapeRegExp(PATH_SEPARATOR)}]*`)

// The rows a navigator shows: the folders in the open folder, or every match below it while searching,
// then the recipes, sorted.
export const navigatorItems = ({folders, recipes, folderId, filterValues, sortingOrder = 'updateTime', sortingDirection = -1}) => {
    const matched = filterValues.length ? searchTree({folders, recipes, filterValues, folderId}) : null
    const shown = matched ? matched.folders : childFolders(folders, folderId)
    const found = matched ? matched.recipes : folderRecipes(recipes, folderId)
    const sorted = _.orderBy(
        found,
        recipe => sortingOrder === 'name' ? recipe.name.toUpperCase() : recipe.updateTime,
        sortingDirection === 1 ? 'asc' : 'desc'
    )
    return [
        ...shown.map(folder => ({kind: 'folder', id: folder.id, folder})),
        ...sorted.map(recipe => ({kind: 'recipe', id: recipe.id, recipe}))
    ]
}
