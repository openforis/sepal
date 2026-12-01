import {catchError, concat, defer, EMPTY, filter, map, reduce, tap} from 'rxjs'

import {select} from '~/store'
import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

import {folderLabel} from './folderLabel'
import {createFolderEntry, moveEntry, removeEntry, renameFolderEntry} from './historyEntries'
import {checkHistoryAfter, recordAction} from './listHistory'
import {isListRefusal, listWriteRefused, reloadLists} from './listRefusals'
import {createFolder$, moveFolder$, moveRecipes$, removeItems$, renameFolder$, saveFolderDefaults$} from './listWrites'
import {at, splitByNameClash, topMostItems} from './recipeTree'

// A folder created or renamed, a move and a removal go on the list's undo stack once they land, holding the values
// the server stored. An item is a recipe or a folder as a drag carries it, {kind, id, folderId}, where folderId is
// the folder holding it.

export const createFolder = folder =>
    createFolder$(folder).pipe(
        storedFolder(folder.id),
        checkHistoryAfter()
    ).subscribe({
        next: created => recordAction(createFolderEntry(created)),
        error: folderWriteFailed
    })

// A rename to the name already there changes nothing, so it is neither sent nor recorded.
export const renameFolder = (folder, name) =>
    defer(() => {
        const from = current(folder).name
        if (name === from) {
            return EMPTY
        }
        return renameFolder$(folder.id, {from, to: name}).pipe(
            storedFolder(folder.id),
            map(stored => ({id: folder.id, from, to: stored.name}))
        )
    }).pipe(
        checkHistoryAfter()
    ).subscribe({
        next: renamed => recordAction(renameFolderEntry(renamed)),
        error: folderWriteFailed
    })

export const rememberFolderDefaults = (folderId, defaults) =>
    saveFolderDefaults$(folderId, defaults)
        .subscribe({error: error => console.error('Could not remember the folder defaults', error)})

// Each item returns where it came from on undo, which is not one folder when a search moved several at once.
export const moveItems = (items, folderId) => {
    const moving = itemsToMove(items, folderId)
    const recipes = moving.filter(({kind}) => kind === 'recipe')
    const folders = foldersFreeToMove(moving.filter(({kind}) => kind === 'folder').map(({id}) => id), folderId)
    if (!recipes.length && !folders.length) {
        return
    }
    concat(
        recipes.length ? recipesMoved$(recipes, folderId) : EMPTY,
        foldersMoved$(folders, folderId)
    ).pipe(
        committed(),
        checkHistoryAfter()
    ).subscribe(moved => recordAction(moveEntry(moved, select('process.folders') ?? [], folderId)))
}

// An item inside a moved folder goes with it, as in a removal, never on its own.
export const itemsToMove = (items, folderId) => {
    const folders = select('process.folders') ?? []
    return topMostItems(folders, items)
        .filter(item => at(placedIn(folders, item)) !== at(folderId))
}

// Where the store shows an item now: the folder holding a recipe, or a folder's parent.
const placedIn = (folders, item) => {
    if (item.kind === 'recipe') {
        return listedFolderId(item)
    }
    const stored = folders.find(({id}) => id === item.id)
    return stored ? stored.parentId : item.folderId
}

// One request takes the top-most items: each folder goes with everything below it, and each recipe whatever folder
// it is in. The entry keeps where each recipe was, for a redo to expect it there, but only the recipes the server
// says this removal took: an undo restoring one another tab removed first would revert that tab's change.
export const removeItems = items => {
    const {folders, recipes} = removal(items)
    if (!folders.length && !recipes.length) {
        return
    }
    removeItems$({folders: folders.map(asSeen), recipes: recipes.map(({id}) => id)}).pipe(
        map(({removedIds, branch}) => ({folders, recipes: recipes.filter(({id}) => removedIds.includes(id)), branch})),
        filter(removed => removed.folders.length > 0 || removed.recipes.length > 0),
        checkHistoryAfter()
    ).subscribe({
        next: removed => recordAction(removeEntry(removed)),
        error: error => removeFailed(error, folders)
    })
}

// A folder moves as it is now, so a rename made since is kept, and one no longer there is left alone. One
// whose name the destination already holds stays where it is, and says so; the rest of the move goes on.
const foldersFreeToMove = (folderIds, folderId) => {
    const folders = select('process.folders') ?? []
    const [movable, clashing] = splitByNameClash({
        folders,
        moving: folders.filter(({id}) => folderIds.includes(id)),
        targetFolderId: folderId
    })
    if (clashing.length) {
        Notifications.warning({
            message: msg('process.folder.move.nameTaken', {
                folder: folderLabel(folders, folderId),
                names: clashing.map(({name}) => name).join(', ')
            })
        })
    }
    return movable
}

const recipesMoved$ = (recipes, folderId) =>
    defer(() => {
        const moves = recipes.map(recipe => ({id: recipe.id, from: listedFolderId(recipe), to: rootOrId(folderId)}))
        return moveRecipes$(moves.map(({id, from}) => ({id, folderId: from})), folderId).pipe(
            map(() => ({recipes: moves}))
        )
    }).pipe(tap({error: recipeMoveFailed}))

// One save at a time: each answers with the whole folder list, and the answer applied last has to hold every
// move.
const foldersMoved$ = (folders, parentId) =>
    concat(...folders.map(folder =>
        defer(() => {
            const from = rootOrId(current(folder).parentId)
            return moveFolder$(folder.id, {from, to: rootOrId(parentId)}).pipe(
                storedFolder(folder.id),
                map(stored => ({folders: [{id: folder.id, from, to: stored.parentId}]}))
            )
        }).pipe(tap({error: folderWriteFailed}))
    ))

// Each folder as the store shows it, and each recipe in the folder the store shows it in.
const removal = items => {
    const topMost = topMostItems(select('process.folders') ?? [], items)
    return {
        folders: topMost
            .filter(({kind}) => kind === 'folder')
            .map(({folder}) => folderValues(current(folder))),
        recipes: topMost
            .filter(({kind}) => kind === 'recipe')
            .map(recipe => ({id: recipe.id, folderId: listedFolderId(recipe)}))
    }
}

// What the requests of one action applied, up to the first one that failed: that one has reported itself, and
// those after it are not sent. Nothing comes when nothing applied.
const committed = () => source$ => source$.pipe(
    catchError(() => EMPTY),
    reduce((applied, part) => ({
        recipes: [...applied.recipes, ...(part.recipes ?? [])],
        folders: [...applied.folders, ...(part.folders ?? [])]
    }), {recipes: [], folders: []}),
    filter(({recipes, folders}) => recipes.length > 0 || folders.length > 0)
)

// Each recipe goes with the folder the store shows it in when the request is sent, and the root as null. Only a
// recipe the list does not hold falls back to its own folder.
const listedFolderId = recipe => {
    const listed = (select('process.recipes') ?? []).find(({id}) => id === recipe.id)
    return rootOrId(listed ? listed.folderId : recipe.folderId)
}

// The folder as the answering folder list holds it. A list without it means a removal elsewhere hid it: the write
// landed, but there is nothing to undo and nothing to report.
const storedFolder = folderId => folders$ => folders$.pipe(
    map(folders => folders.find(({id}) => id === folderId)),
    filter(stored => stored !== undefined),
    map(folderValues)
)

const folderValues = ({id, name, parentId, defaultAssetFolder, defaultWorkspaceFolder}) =>
    ({id, name, parentId: rootOrId(parentId), defaultAssetFolder, defaultWorkspaceFolder})

const asSeen = ({id, name, parentId}) => ({id, name, parentId})

const rootOrId = id => id || null

const current = folder =>
    (select('process.folders') ?? []).find(({id}) => id === folder.id) ?? folder

const folderWriteFailed = error =>
    isListRefusal(error) ? listWriteRefused(error) : folderUpdateFailed(error)

const recipeMoveFailed = error =>
    recipeWriteFailed(error, 'process.recipe.move.error')

const recipeWriteFailed = (error, messageKey) => {
    if (isListRefusal(error)) {
        listWriteRefused(error)
    } else {
        Notifications.error({message: msg(messageKey), error})
    }
}

// Any failure means this tab's copy of the tree may disagree with the server's, so both lists load again.
const removeFailed = (error, folders) => {
    if (isListRefusal(error)) {
        listWriteRefused(error)
    } else {
        Notifications.error({
            message: msg(folders.length ? 'process.folder.remove.error' : 'process.recipe.remove.error'),
            error
        })
        reloadLists()
    }
}

const folderUpdateFailed = error =>
    Notifications.error({message: msg('process.folder.update.error'), error})
