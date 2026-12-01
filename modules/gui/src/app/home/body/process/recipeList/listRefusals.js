import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

import {loadFolders$, loadRecipes$} from '../recipe'

const REFUSALS = {
    FOLDER_CHANGED: 'process.recipeList.refused.folderChanged',
    RECIPE_PLACEMENT_CHANGED: 'process.recipeList.refused.placementChanged',
    FOLDER_NAME_TAKEN: 'process.recipeList.refused.nameTaken',
    FOLDER_EXISTS: 'process.recipeList.refused.folderExists',
    FOLDER_NOT_FOUND: 'process.recipeList.refused.folderNotFound',
    FOLDER_CYCLE: 'process.folder.update.cycle',
    FOLDER_PARENT_NOT_FOUND: 'process.folder.update.parentNotFound',
    FOLDER_NAME_INVALID: 'process.folder.update.nameInvalid'
}

const HISTORY_REASONS = {
    FOLDER_CHANGED: 'process.recipeList.history.reason.changed',
    RECIPE_PLACEMENT_CHANGED: 'process.recipeList.history.reason.changed',
    FOLDER_NOT_FOUND: 'process.recipeList.history.reason.changed',
    FOLDER_NAME_TAKEN: 'process.recipeList.history.reason.nameTaken',
    FOLDER_PARENT_NOT_FOUND: 'process.recipeList.history.reason.parentNotFound',
    FOLDER_CYCLE: 'process.recipeList.history.reason.cycle'
}

export const isListRefusal = error =>
    Object.hasOwn(REFUSALS, error.response?.code)

// Tells the user once why a list write was refused, then reloads both lists: a refusal means this tab's copy
// of them is out of date. It does not look at which recipes the server named, which may be none.
export const listWriteRefused = error => {
    const key = isListRefusal(error) ? REFUSALS[error.response.code] : 'process.folder.update.error'
    Notifications.error({message: msg(key), error})
    reloadLists()
}

// An undo or redo goes back over what an action did, so its refusal names that action and says why it no longer
// fits: a warning, as the cause is a change made elsewhere. A failure for another cause stays an error. operation
// is 'undo' or 'redo'.
export const historyRefused = (error, {operation, action}) => {
    const reason = HISTORY_REASONS[error.response?.code]
    const values = {action, reason: msg(reason ?? 'process.recipeList.history.reason.failed')}
    const message = operation === 'redo'
        ? msg('process.recipeList.history.refused.redo', values)
        : msg('process.recipeList.history.refused.undo', values)
    if (reason) {
        Notifications.warning({message})
    } else {
        Notifications.error({message, error})
    }
    reloadLists()
}

export const reloadLists = () => {
    loadFolders$().subscribe({error: reloadFailed})
    loadRecipes$().subscribe({error: reloadFailed})
}

const reloadFailed = error =>
    console.error('Could not reload the recipe list', error)
