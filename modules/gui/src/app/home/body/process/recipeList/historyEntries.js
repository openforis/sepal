import _ from 'lodash'
import {concat, defer} from 'rxjs'

import {msg} from '~/translate'

import {folderLabel} from './folderLabel'
import {setHistoryEntries} from './listHistory'
import {folderMoved, folderRenamed, itemsRemoved, itemsRestored, recipesMoved} from './listOutcomes'
import {moveRecipes$, removeItems$, restoreItems$, updateFolder$} from './listWrites'

const NO_BRANCH = {folders: [], recipes: []}

// What each kind of list action stores, and how it is undone and redone. An entry holds the values the server
// stored, and undo and redo send only those: the store also shows other tabs' changes, and an undo sent from it
// would overwrite them. The server refuses one that no longer fits what it holds. undone and redone tell that
// beforehand, as far as this tab's lists show: they give the lists as the same requests would leave them, or null
// where one would be refused.
//   move:         {recipes: [{id, from, to}], folders: [{id, from, to}]}
//   createFolder: {folder}, as created
//   renameFolder: {id, from, to}
//   remove:       {recipes: [{id, folderId}], folders: [folder], branch}, each folder as it was, defaults included;
//                 branch is {folders: [folder], recipes: [{id, folderId}]}, what the lists showed below the folders
export const historyEntries = {
    move: {
        undo: entry => moved$(reversed(entry)),
        redo: entry => moved$(entry),
        undone: (lists, entry) => moved(lists, reversed(entry)),
        redone: (lists, entry) => moved(lists, entry)
    },
    // An undo hides the folder with whatever another tab has put into it since, and its redo brings all of it back.
    createFolder: {
        undo: ({folder}) => removeItems$({folders: [asSeen(folder)], recipes: []}),
        redo: ({folder}) => restoreItems$({folderIds: [folder.id], recipeIds: []}),
        undone: (lists, {folder}) => itemsRemoved(lists, {folders: [folder], recipes: []}),
        redone: (lists, {folder}) => itemsRestored(lists, {folders: [folder], recipes: [], branch: NO_BRANCH})
    },
    renameFolder: {
        undo: entry => renamed$(swapped(entry)),
        redo: entry => renamed$(entry),
        undone: (lists, entry) => folderRenamed(lists, swapped(entry)),
        redone: (lists, entry) => folderRenamed(lists, entry)
    },
    // The server marks only the folders, so one restore brings back everything below them as it is now, and one
    // removal hides it again. The branch serves the check alone: without it, an older step naming an item below a
    // folder would be cut as soon as the lists drop the branch.
    remove: {
        undo: ({recipes, folders}) => restoreItems$({folderIds: idsOf(folders), recipeIds: idsOf(recipes)}),
        redo: ({recipes, folders}) => removeItems$({folders: folders.map(asSeen), recipes}),
        undone: (lists, entry) => itemsRestored(lists, entry),
        redone: (lists, entry) => itemsRemoved(lists, entry)
    }
}

setHistoryEntries(historyEntries)

// `folders` is the folder list the label names the destination, and a single folder moved, from.
export const moveEntry = (moved, folders, folderId) => ({
    kind: 'move',
    label: msg('process.recipeList.history.action.move', {
        ...counts(moved, ({id}) => folders.find(folder => folder.id === id)?.name ?? ''),
        folder: folderLabel(folders, folderId)
    }),
    ...moved
})

export const createFolderEntry = folder => ({
    kind: 'createFolder',
    label: msg('process.recipeList.history.action.createFolder', {name: folder.name}),
    folder
})

export const renameFolderEntry = ({id, from, to}) => ({
    kind: 'renameFolder',
    label: msg('process.recipeList.history.action.renameFolder', {from, to}),
    id,
    from,
    to
})

export const removeEntry = removed => {
    const labelCounts = counts(removed, ({name}) => name)
    return {
        kind: 'remove',
        label: labelCounts.kind === 'mixed'
            ? msg('process.recipeList.history.action.removeMixed', labelCounts)
            : msg('process.recipeList.history.action.remove', labelCounts),
        ...removed
    }
}

// One request per destination, each recipe expected where the entry has it now.
const moved$ = ({recipes, folders}) => concat(
    ..._.map(_.groupBy(recipes, ({to}) => to), moves =>
        defer(() => moveRecipes$(moves.map(({id, from}) => ({id, folderId: from})), moves[0].to))
    ),
    ...folders.map(({id, from, to}) => updateFolder$(id, {parentId: {from, to}}))
)

const moved = (lists, {recipes, folders}) =>
    eachFolder(folders, folderMoved, recipesMoved(lists, recipes))

const renamed$ = ({id, from, to}) =>
    updateFolder$(id, {name: {from, to}})

const reversed = ({recipes, folders}) => ({
    recipes: recipes.map(swapped),
    folders: folders.map(swapped)
})

const swapped = ({id, from, to}) => ({id, from: to, to: from})

// A folder as a removal expects to find it.
const asSeen = ({id, name, parentId}) => ({id, name, parentId})

const idsOf = items => items.map(({id}) => id)

// The lists after one write per folder, in the order the requests go, or null from the first one refused.
const eachFolder = (folders, written, lists) =>
    folders.reduce((after, folder) => after && written(after, folder), lists)

const counts = ({recipes, folders}, folderName) => ({
    kind: recipes.length && folders.length ? 'mixed' : folders.length ? 'folder' : 'recipe',
    recipes: recipes.length,
    folders: folders.length,
    name: folders.length === 1 ? folderName(folders[0]) : ''
})
