import {Subject} from 'rxjs'

import {storedUsername} from '#sepal/username'

import {currentVersionForType} from './migration/registry.js'

const ADMIN_ROLE = 'application_admin'

class RecipeService {
    #recipeRepository
    #folderRepository
    #placementRepository
    #changes = new Subject()

    // Emits {username, changed} once after each committed write that alters a user's lists.
    changes$ = this.#changes.asObservable()

    constructor({recipeRepository, folderRepository, placementRepository}) {
        this.#recipeRepository = recipeRepository
        this.#folderRepository = folderRepository
        this.#placementRepository = placementRepository
    }

    async loadRecipe({principal, recipeId}) {
        const stored = await this.#recipeRepository.findRecipe(recipeId)
        return stored && isVisibleTo(principal, stored.owner) ? stored.recipe : null
    }

    listRecipes({principal}) {
        return this.#recipeRepository.listRecipes(principal.username)
    }

    async saveRecipe({principal, recipe, expectedRevision}) {
        const result = await this.#recipeRepository.saveRecipe({
            ...recipe,
            owner: principal.username,
            typeVersion: currentVersionForType(recipe.type),
            expectedRevision
        })
        if (result.outcome === 'saved' && (expectedRevision == null || result.renamed)) {
            this.#announce(principal, ['recipes'])
        }
        return result
    }

    async removeRecipes({principal, recipeIds}) {
        const result = await this.#placementRepository.removeRecipes(recipeIds, principal.username)
        return await this.#recipesAfter(result, principal)
    }

    async removeItems({principal, folders, recipes}) {
        const result = await this.#placementRepository.removeItems({owner: principal.username, folders, recipes})
        return await this.#listsAfter(result, principal)
    }

    async restoreItems({principal, folderIds, recipeIds}) {
        const result = await this.#placementRepository.restoreItems({owner: principal.username, folderIds, recipeIds})
        return await this.#listsAfter(result, principal)
    }

    async moveRecipes({principal, folderId, recipes}) {
        const result = await this.#placementRepository.moveRecipes({folderId, recipes, owner: principal.username})
        return await this.#recipesAfter(result, principal)
    }

    listFolders({principal}) {
        return this.#folderRepository.listFolders(principal.username)
    }

    async createFolder({principal, folder}) {
        const result = await this.#folderRepository.createFolder({...folder, owner: principal.username})
        return await this.#foldersAfter(result, principal)
    }

    async updateFolder({principal, folderId, name, parentId}) {
        const result = await this.#folderRepository.updateFolder({id: folderId, owner: principal.username, name, parentId})
        return await this.#foldersAfter(result, principal)
    }

    async saveFolderDefaults({principal, folderId, defaults}) {
        const result = await this.#folderRepository.saveFolderDefaults({
            id: folderId,
            owner: principal.username,
            defaultAssetFolder: defaults.defaultAssetFolder,
            defaultWorkspaceFolder: defaults.defaultWorkspaceFolder
        })
        return await this.#foldersAfter(result, principal)
    }

    #announce(principal, changed) {
        this.#changes.next({username: storedUsername(principal.username), changed})
    }

    async #recipesAfter(result, principal) {
        if (SUCCESS_OUTCOMES.has(result.outcome)) {
            this.#announce(principal, ['recipes'])
            return {...result, recipes: await this.#recipeRepository.listRecipes(principal.username)}
        } else {
            return result
        }
    }

    // Both lists change together: a folder's visibility decides which recipes are listed.
    async #listsAfter(result, principal) {
        if (SUCCESS_OUTCOMES.has(result.outcome)) {
            this.#announce(principal, ['folders', 'recipes'])
            return {
                ...result,
                folders: await this.#folderRepository.listFolders(principal.username),
                recipes: await this.#recipeRepository.listRecipes(principal.username)
            }
        } else {
            return result
        }
    }

    async #foldersAfter(result, principal) {
        if (SUCCESS_OUTCOMES.has(result.outcome)) {
            this.#announce(principal, ['folders'])
            return {outcome: result.outcome, folders: await this.#folderRepository.listFolders(principal.username)}
        } else {
            return result
        }
    }
}

const SUCCESS_OUTCOMES = new Set(['created', 'updated', 'saved', 'removed', 'moved', 'restored'])

// A recipe someone else owns is reported missing rather than forbidden, so ownership stays undisclosed.
const isVisibleTo = (principal, owner) =>
    storedUsername(owner) === storedUsername(principal.username) || (principal.roles || []).includes(ADMIN_ROLE)

export {RecipeService}
