import {defer, map, tap} from 'rxjs'

import {actionBuilder} from '~/action-builder'
import api from '~/apiRegistry'
import {select} from '~/store'
import {closeTab} from '~/widget/tabs/tabActions'

import {folderWrites} from '../folderWrites'
import {forgetRecipeSaveState, mergeListing, startListingRequest} from '../recipe'
import {LISTING_STATE_PATH, touchedListing} from '../recipeSession/recipeListing'
import {branchOf} from './recipeTree'

// Every write the recipe list sends to the server, and the store change that applies its answer.

export const createFolder$ = folder =>
    folderWrites.track(api.folder.create$(folder)).pipe(foldersSet('CREATE_FOLDER'))

// name and parentId are each {from, to}, as the server takes them.
export const renameFolder$ = (folderId, name) =>
    folderUpdated$(folderId, {name}, 'RENAME_FOLDER')

export const moveFolder$ = (folderId, parentId) =>
    folderUpdated$(folderId, {parentId}, 'MOVE_FOLDER')

// An undo or redo of a rename or a move.
export const updateFolder$ = (folderId, change) =>
    folderUpdated$(folderId, change, 'UPDATE_FOLDER')

export const saveFolderDefaults$ = (folderId, defaults) =>
    folderWrites.track(api.folder.saveDefaults$(folderId, defaults)).pipe(foldersSet('SET_FOLDER_DEFAULTS'))

// The merge keeps the local entry of a recipe with a save outstanding, and that entry still names the folder it
// left, so the move is applied to the merged listing as well. recipes are {id, folderId}, as the server expects.
export const moveRecipes$ = (recipes, folderId) => {
    const request = startListingRequest()
    const recipeIds = recipes.map(({id}) => id)
    return api.recipe.move$(recipes, folderId).pipe(
        map(response => {
            const {recipes: listed, listingState} = mergeListing(request, response)
            const loadedRecipes = select('process.loadedRecipes') || {}
            recipeIds
                .filter(id => loadedRecipes[id])
                .reduce(
                    (builder, id) => builder.set(['process.loadedRecipes', id, 'folderId'], folderId),
                    actionBuilder('MOVE_RECIPES', {recipeIds, folderId})
                        .set('process.recipes', listed.map(recipe =>
                            recipeIds.includes(recipe.id) ? {...recipe, folderId} : recipe
                        ))
                        .set(LISTING_STATE_PATH, touchedListing(listingState, recipeIds))
                ).dispatch()
        })
    )
}

// folders are {id, name, parentId} and recipes ids or {id, folderId}, as the server takes them. The server hides
// everything below the folders. The recipes asked for, and those of the branch as the lists showed it when the
// request was sent, leave this tab unless the answer still lists them: another tab may have moved one out first.
// Emits {removedIds, branch}, for an undo to know what went.
export const removeItems$ = ({folders, recipes}) => defer(() => {
    const request = startListingRequest()
    const branch = listedBranch(folders.map(({id}) => id))
    const removingIds = [...recipes.map(recipe => recipe.id ?? recipe), ...branch.recipes.map(({id}) => id)]
    return folderWrites.track(api.recipe.removeItems$({folders, recipes})).pipe(
        map(({folders: listedFolders, recipes: listedRecipes, removedIds}) => {
            const leavingIds = unlistedIds(removingIds, listedRecipes)
            const leaving = new Set(leavingIds)
            forgetSaveStates(leavingIds)
            // The merge can keep a leaving recipe's local entry (a save outstanding or just forgotten, a newer
            // listing already merged), so the leaving recipes are dropped by id.
            const {recipes: merged, listingState} = mergeListing(request, listedRecipes)
            leavingIds.reduce(
                (builder, recipeId) => builder.del(['process.loadedRecipes', recipeId]),
                actionBuilder('REMOVE_LIST_ITEMS', {folders, recipes})
                    .set('process.folders', listedFolders)
                    .set('process.recipes', merged.filter(({id}) => !leaving.has(id)))
                    .set(LISTING_STATE_PATH, touchedListing(listingState, leavingIds))
            ).dispatch()
            leavingIds.forEach(recipeId => closeTab(recipeId, 'process'))
            return {removedIds, branch}
        })
    )
})

// The recipes that come back below the folders are stamped as touched with those asked for, so a listing already
// in flight does not take them back.
export const restoreItems$ = ({folderIds, recipeIds}) => defer(() => {
    const request = startListingRequest()
    return folderWrites.track(api.recipe.restoreItems$({folders: folderIds, recipes: recipeIds})).pipe(
        map(({folders: listedFolders, recipes: listedRecipes}) => {
            const restoredIds = [
                ...recipeIds,
                ...branchOf(listedFolders, listedRecipes, folderIds).recipes.map(({id}) => id)
            ]
            const {recipes: merged, listingState} = mergeListing(request, listedRecipes)
            actionBuilder('RESTORE_LIST_ITEMS', {folderIds, recipeIds})
                .set('process.folders', listedFolders)
                .set('process.recipes', merged)
                .set(LISTING_STATE_PATH, touchedListing(listingState, restoredIds))
                .dispatch()
        })
    )
})

const folderUpdated$ = (folderId, change, type) =>
    folderWrites.track(api.folder.update$(folderId, change)).pipe(foldersSet(type))

const listedBranch = folderIds => {
    const {folders, recipes} = branchOf(select('process.folders') || [], select('process.recipes') || [], folderIds)
    return {folders, recipes: recipes.map(({id, folderId}) => ({id, folderId}))}
}

const unlistedIds = (recipeIds, listed) => {
    const listedIds = new Set(listed.map(({id}) => id))
    return [...new Set(recipeIds)].filter(id => !listedIds.has(id))
}

// Each forget is a store change of its own, and only a recipe with a save state has one to forget.
const forgetSaveStates = recipeIds => {
    const saves = select('process.saveStates') || {}
    recipeIds
        .filter(recipeId => saves[recipeId])
        .forEach(recipeId => forgetRecipeSaveState(recipeId))
}

// Every folder write answers with the user's whole folder list, which becomes the one this tab shows.
const foldersSet = type => tap(folders =>
    actionBuilder(type)
        .set('process.folders', folders)
        .dispatch()
)
