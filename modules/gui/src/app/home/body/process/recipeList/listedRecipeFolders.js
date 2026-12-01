import {actionBuilder} from '~/action-builder'
import {select, subscribe} from '~/store'

import {at} from './recipeTree'

// Another tab's move reaches this tab as a new recipe list, never as a change to the copy this tab loaded, which the
// tab tooltip, move dialog, export defaults and tab rename read. A recipe the list does not hold keeps its own.
export const watchListedRecipeFolders = () => {
    let previous = select('process.recipes')
    return subscribe('process.recipes', recipes => {
        if (recipes !== previous) {
            previous = recipes
            followListedFolders(recipes ?? [])
        }
    })
}

const followListedFolders = recipes => {
    const loadedRecipes = select('process.loadedRecipes') || {}
    const moved = recipes.filter(({id, folderId}) =>
        loadedRecipes[id] && at(loadedRecipes[id].folderId) !== at(folderId)
    )
    if (moved.length) {
        moved.reduce(
            (builder, {id, folderId}) => builder.set(['process.loadedRecipes', id, 'folderId'], at(folderId)),
            actionBuilder('FOLLOW_LISTED_FOLDERS', {recipeIds: moved.map(({id}) => id)})
        ).dispatch()
    }
}
