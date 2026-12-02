import _ from 'lodash'

import {actionBuilder} from '~/action-builder'
import {select, subscribe} from '~/store'
import {closeTab} from '~/widget/tabs/tabActions'

import {forgetRecipeSaveState} from '../recipe'

// The server stops listing a removed recipe, whether removed alone or with its folder, and refuses its next save, so its
// tab closes as a removed recipe's does, edits not saved included. This covers what removeItems$ cannot see: a recipe
// not saved yet in a removed folder, and a removal made in another tab, which arrives as a reloaded list.

// Closes the open recipes that leave the folder or the recipe list each time the store takes a new one. The store tells
// of every change, so a list is new by its identity. One change can replace both lists, as a removal's answer does, so
// both are judged at once: a tab closed twice in a tick selects the first tab, not its neighbour. Returns a function
// that stops it.
export const watchHiddenRecipeTabs = () => {
    let previous = listsOf(select('process'))
    return subscribe('process', processState => {
        const lists = listsOf(processState)
        if (lists.folders !== previous.folders || lists.recipes !== previous.recipes) {
            const earlier = previous
            previous = lists
            const open = openRecipes()
            closeRecipes(_.union(
                recipesInLeftFolders(earlier.folders, lists.folders, open.filter(recipe => recipe.draft)),
                recipesThatLeftTheList(earlier.recipes, lists.recipes, open.map(({id}) => id))
            ))
        }
    })
}

// openRecipes are {id, folderId}. The folders that left are those the earlier list held and the new one does not, so
// a folder this tab never listed is not one of them: an admin can open a recipe of another user's folder.
export const recipesInLeftFolders = (previousFolders, folders, openRecipes) => {
    if (!previousFolders || !folders) {
        return []
    }
    const listed = new Set(folders.map(({id}) => id))
    const left = new Set(previousFolders.map(({id}) => id).filter(id => !listed.has(id)))
    return openRecipes.filter(({folderId}) => left.has(folderId)).map(({id}) => id)
}

// The recipes that left are those a listing put in the earlier list and the new list does not hold.
export const recipesThatLeftTheList = (previousRecipes, recipes, openRecipeIds) => {
    if (!previousRecipes || !recipes) {
        return []
    }
    const held = new Set(recipes.map(({id}) => id))
    const left = new Set(previousRecipes.filter(entry => isListed(entry) && !held.has(entry.id)).map(({id}) => id))
    return openRecipeIds.filter(id => left.has(id))
}

const listsOf = processState =>
    ({folders: processState?.folders, recipes: processState?.recipes})

// A recipe is where the list places it: another tab's move reaches the list, not the copy this tab loaded. One the
// list does not hold, such as a recipe not saved yet or one that just left it, is where its loaded copy is. A tab with
// neither is left alone: the removal that dropped its copy closes it.
const openRecipes = () => {
    const listed = new Map((select('process.recipes') || []).map(recipe => [recipe.id, recipe]))
    const loadedRecipes = select('process.loadedRecipes') || {}
    return (select('process.tabs') || []).flatMap(({id}) => {
        const recipe = listed.get(id) ?? loadedRecipes[id]
        // Folder and recipe lists arrive independently. Only a draft has no saved placement to wait for.
        if (!recipe) {
            return []
        }
        const draft = !isListed(recipe) && recipe.revision == null && loadedRecipes[id]?.revision == null
        return [{id, folderId: recipe.folderId, draft}]
    })
}

// Only a listing gives an entry its updateTime. A revision is no proof: the session writes one for each recipe it opens
// (recipeSession.js), an admin's recipe of another user included, which no listing of this user holds. An entry this
// tab added before a first save was acknowledged has neither, and its tab may hold the only copy.
const isListed = ({updateTime}) => updateTime != null

// Forgetting a save state is a store change of the session's own, so only the loaded copies go in one change.
const closeRecipes = recipeIds => {
    if (!recipeIds.length) {
        return
    }
    const saves = select('process.saveStates') || {}
    recipeIds
        .filter(recipeId => saves[recipeId])
        .forEach(recipeId => forgetRecipeSaveState(recipeId))
    recipeIds.reduce(
        (builder, recipeId) => builder.del(['process.loadedRecipes', recipeId]),
        actionBuilder('CLOSE_HIDDEN_RECIPES', {recipeIds})
    ).dispatch()
    recipeIds.forEach(recipeId => closeTab(recipeId, 'process'))
}
