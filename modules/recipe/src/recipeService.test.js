import assert from 'node:assert/strict'
import {beforeEach, describe, test} from 'node:test'

import {fakeRepositories} from '../test/fakeRepositories.js'
import {currentVersionForType} from './migration/registry.js'
import {RecipeService} from './recipeService.js'

let recipeRepository
let folderRepository
let placementRepository
let service

beforeEach(() => {
    ({recipeRepository, folderRepository, placementRepository} = fakeRepositories())
    service = new RecipeService({recipeRepository, folderRepository, placementRepository})
})

describe('changes$', () => {
    test('announces each write\'s changed lists, and nothing for a content save that keeps the name', async () => {
        const announced = []
        service.changes$.subscribe(change => announced.push(change))
        const folder = folderToStore()
        const stored = recipeToStore()
        const announcedBy = async write => {
            announced.length = 0
            await write()
            return announced.map(({username, changed}) => ({username, changed}))
        }
        const foldersChanged = [{username: owner.username, changed: ['folders']}]
        const recipesChanged = [{username: owner.username, changed: ['recipes']}]

        const afterCreateFolder = await announcedBy(() => service.createFolder({principal: owner, folder}))
        const afterUpdateFolder = await announcedBy(
            () => service.updateFolder({principal: owner, folderId: folder.id, name: {from: folder.name, to: 'Renamed'}})
        )
        const afterDefaults = await announcedBy(
            () => service.saveFolderDefaults({principal: owner, folderId: folder.id, defaults: {}})
        )
        const afterNewSave = await announcedBy(() => service.saveRecipe({principal: owner, recipe: stored}))
        const {revision} = await recipeRepository.findRecipe(stored.id).then(({recipe}) => recipe)
        const afterSameNameSave = await announcedBy(() => service.saveRecipe({
            principal: owner, recipe: {...stored, content: aRecipeContent({edited: true})}, expectedRevision: revision
        }))
        const afterRenamingSave = await announcedBy(() => service.saveRecipe({
            principal: owner, recipe: {...stored, name: 'Renamed'}, expectedRevision: revision + 1
        }))
        const afterMove = await announcedBy(() => service.moveRecipes({
            principal: owner, folderId: folder.id, recipes: [{id: stored.id, folderId: null}]
        }))
        const afterRemove = await announcedBy(() => service.removeRecipes({principal: owner, recipeIds: [stored.id]}))

        assert.deepEqual(afterCreateFolder, foldersChanged)
        assert.deepEqual(afterUpdateFolder, foldersChanged)
        assert.deepEqual(afterDefaults, foldersChanged)
        assert.deepEqual(afterNewSave, recipesChanged)
        assert.deepEqual(afterSameNameSave, [])
        assert.deepEqual(afterRenamingSave, recipesChanged)
        assert.deepEqual(afterMove, recipesChanged)
        assert.deepEqual(afterRemove, recipesChanged)
    })

    test('announces folders and recipes once after removing items', async () => {
        const folder = folderToStore()
        await folderRepository.createFolder(folder)
        const announced = []
        service.changes$.subscribe(change => announced.push(change))

        await service.removeItems({
            principal: owner, folders: [{id: folder.id, name: folder.name, parentId: null}], recipes: []
        })

        assert.deepEqual(announced, [{username: owner.username, changed: ['folders', 'recipes']}])
    })

    test('announces folders and recipes once after restoring items', async () => {
        const folder = folderToStore()
        await folderRepository.createFolder(folder)
        await service.removeItems({
            principal: owner, folders: [{id: folder.id, name: folder.name, parentId: null}], recipes: []
        })
        const announced = []
        service.changes$.subscribe(change => announced.push(change))

        await service.restoreItems({principal: owner, folderIds: [folder.id], recipeIds: []})

        assert.deepEqual(announced, [{username: owner.username, changed: ['folders', 'recipes']}])
    })

    test('announces nothing for a refused write', async () => {
        const announced = []
        service.changes$.subscribe(change => announced.push(change))

        const removal = await service.removeItems({
            principal: owner, folders: [{id: 'unknown', name: 'x', parentId: null}], recipes: []
        })
        const restore = await service.restoreItems({principal: owner, folderIds: ['unknown'], recipeIds: []})

        assert.equal(removal.outcome, 'notFound')
        assert.equal(restore.outcome, 'notFound')
        assert.deepEqual(announced, [])
    })
})

describe('loadRecipe', () => {
    test('returns a recipe to its owner regardless of username case', async () => {
        const stored = recipeToStore()
        const {revision} = await recipeRepository.saveRecipe(stored)

        const recipe = await service.loadRecipe({principal: {...owner, username: 'BOB'}, recipeId: stored.id})

        assert.deepEqual(recipe, {...stored.content, folderId: stored.folderId, revision})
    })

    test('returns a recipe to its owner, with placement and revision', async () => {
        const folder = folderToStore()
        await folderRepository.createFolder(folder)
        const stored = recipeToStore({folderId: folder.id})
        const {revision} = await recipeRepository.saveRecipe(stored)

        const recipe = await service.loadRecipe({principal: owner, recipeId: stored.id})

        assert.deepEqual(recipe, {...stored.content, folderId: stored.folderId, revision})
    })

    test('hides a recipe owned by another user', async () => {
        const stored = recipeToStore()
        await recipeRepository.saveRecipe(stored)

        const recipe = await service.loadRecipe({principal: anotherUser, recipeId: stored.id})

        assert.equal(recipe, null)
    })

    test('returns a recipe owned by another user to an administrator', async () => {
        const stored = recipeToStore()
        await recipeRepository.saveRecipe(stored)

        const recipe = await service.loadRecipe({principal: administrator, recipeId: stored.id})

        assert.notEqual(recipe, null)
    })

    test('returns nothing for an unknown recipe', async () => {
        const recipe = await service.loadRecipe({principal: owner, recipeId: 'never-saved'})

        assert.equal(recipe, null)
    })
})

describe('saveRecipe', () => {
    test('stores the principal as owner', async () => {
        const recipe = aRecipe()

        await service.saveRecipe({principal: owner, recipe})

        assert.equal((await recipeRepository.findRecipe(recipe.id)).owner, owner.username)
    })

    test('stamps the current schema version for the recipe type', async () => {
        const recipe = aRecipe({type: 'MOSAIC'})

        await service.saveRecipe({principal: owner, recipe})

        assert.deepEqual(await recipeRepository.findRecipesToMigrate(recipe.type, MOSAIC_VERSION), [])
        const toMigrate = await recipeRepository.findRecipesToMigrate(recipe.type, MOSAIC_VERSION + 1)
        assert.equal(toMigrate.length, 1)
        assert.partialDeepStrictEqual(toMigrate, [{id: recipe.id, typeVersion: MOSAIC_VERSION}])
    })
})

describe('removeRecipes', () => {
    test('returns the owner\'s remaining recipes and the ids it removed', async () => {
        const removed = recipeToStore({id: 'to-remove'})
        const kept = recipeToStore({id: 'to-keep'})
        await recipeRepository.saveRecipe(removed)
        await recipeRepository.saveRecipe(kept)

        const result = await service.removeRecipes({principal: owner, recipeIds: [removed.id]})

        assert.equal(result.recipes.length, 1)
        assert.partialDeepStrictEqual(result, {outcome: 'removed', recipes: [{id: kept.id}], removedIds: [removed.id]})
    })
})

describe('removeItems', () => {
    test('answers the folders and recipes left, with the ids of the recipes it removed', async () => {
        const folder = folderToStore({id: 'to-remove'})
        const inside = recipeToStore({id: 'inside', folderId: folder.id})
        const kept = recipeToStore({id: 'to-keep'})
        await folderRepository.createFolder(folder)
        await recipeRepository.saveRecipe(inside)
        await recipeRepository.saveRecipe(kept)

        const result = await service.removeItems({
            principal: owner,
            folders: [{id: folder.id, name: folder.name, parentId: null}],
            recipes: [{id: inside.id, folderId: folder.id}]
        })

        assert.equal(result.outcome, 'removed')
        assert.deepEqual(result.folders, [])
        assert.partialDeepStrictEqual(result, {recipes: [{id: kept.id}], removedIds: [inside.id]})
        assert.equal(result.recipes.length, 1)
    })

    test('reports the repository\'s refusal instead of the lists', async () => {
        const stored = recipeToStore()
        await recipeRepository.saveRecipe(stored)

        const result = await service.removeItems({
            principal: owner, folders: [], recipes: [{id: stored.id, folderId: 'elsewhere'}]
        })

        assert.deepEqual(result, {outcome: 'placementChanged', recipeIds: [stored.id]})
    })
})

describe('restoreItems', () => {
    test('answers the folders and recipes, the restored ones among them', async () => {
        const folder = folderToStore()
        const inside = recipeToStore({folderId: folder.id})
        await folderRepository.createFolder(folder)
        await recipeRepository.saveRecipe(inside)
        await service.removeItems({
            principal: owner,
            folders: [{id: folder.id, name: folder.name, parentId: null}],
            recipes: [{id: inside.id, folderId: folder.id}]
        })

        const result = await service.restoreItems({principal: owner, folderIds: [folder.id], recipeIds: [inside.id]})

        assert.equal(result.outcome, 'restored')
        assert.partialDeepStrictEqual(result, {folders: [{id: folder.id}], recipes: [{id: inside.id}]})
    })
})

describe('moveRecipes', () => {
    test('returns the moved recipe under its new folder', async () => {
        const destination = folderToStore()
        await folderRepository.createFolder(destination)
        const stored = recipeToStore()
        await recipeRepository.saveRecipe(stored)

        const result = await service.moveRecipes({
            principal: owner, folderId: destination.id, recipes: [{id: stored.id, folderId: null}]
        })

        assert.equal(result.recipes.length, 1)
        assert.partialDeepStrictEqual(result, {
            outcome: 'moved',
            recipes: [{id: stored.id, folderId: destination.id}]
        })
    })

    test('reports the repository\'s refusal instead of the recipes', async () => {
        const stored = recipeToStore()
        await recipeRepository.saveRecipe(stored)

        const result = await service.moveRecipes({
            principal: owner, folderId: 'removed-folder', recipes: [{id: stored.id, folderId: null}]
        })

        assert.deepEqual(result, {outcome: 'folderNotFound'})
    })
})

describe('createFolder', () => {
    test('returns the owner\'s folders, the new one among them', async () => {
        const folder = aFolder()

        const result = await service.createFolder({principal: owner, folder})

        assert.equal(result.folders.length, 1)
        assert.partialDeepStrictEqual(result, {
            outcome: 'created',
            folders: [{...folder, username: owner.username}]
        })
    })

    test('reports the repository\'s refusal instead of the folders', async () => {
        const stored = folderToStore()
        await folderRepository.createFolder(stored)

        const result = await service.createFolder({principal: owner, folder: {...aFolder(), id: 'another-id'}})

        assert.deepEqual(result, {outcome: 'nameTaken'})
    })
})

describe('updateFolder', () => {
    test('returns the owner\'s folders, the renamed one among them', async () => {
        const stored = folderToStore()
        await folderRepository.createFolder(stored)

        const result = await service.updateFolder({
            principal: owner, folderId: stored.id, name: {from: stored.name, to: 'Renamed'}
        })

        assert.equal(result.folders.length, 1)
        assert.partialDeepStrictEqual(result, {outcome: 'updated', folders: [{id: stored.id, name: 'Renamed'}]})
    })

    test('reports the repository\'s refusal instead of the folders', async () => {
        const stored = folderToStore()
        await folderRepository.createFolder(stored)

        const result = await service.updateFolder({
            principal: owner, folderId: stored.id, parentId: {from: null, to: stored.id}
        })

        assert.deepEqual(result, {outcome: 'cycle'})
    })
})

describe('saveFolderDefaults', () => {
    test('returns the owner\'s folders, carrying the new defaults', async () => {
        const stored = folderToStore()
        await folderRepository.createFolder(stored)

        const result = await service.saveFolderDefaults({
            principal: owner,
            folderId: stored.id,
            defaults: {defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'work'}
        })

        assert.partialDeepStrictEqual(result, {
            outcome: 'saved',
            folders: [{id: stored.id, defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'work'}]
        })
    })

    test('reports the repository\'s refusal instead of the folders', async () => {
        const result = await service.saveFolderDefaults({
            principal: owner, folderId: 'unknown-folder', defaults: {}
        })

        assert.deepEqual(result, {outcome: 'notFound'})
    })
})

const recipeToStore = ({
    owner: recipeOwner = owner.username,
    typeVersion = MOSAIC_VERSION,
    ...recipe
} = {}) => ({
    ...aRecipe(recipe),
    owner: recipeOwner,
    typeVersion
})

const folderToStore = ({owner: folderOwner = owner.username, ...folder} = {}) => ({
    ...aFolder(folder),
    owner: folderOwner
})

const aRecipe = (over = {}) => ({
    id: 'a-recipe', folderId: null, name: 'A recipe', type: 'MOSAIC', content: aRecipeContent(), ...over
})

const aFolder = (over = {}) => ({id: 'a-folder', name: 'A folder', ...over})

const aRecipeContent = (over = {}) => ({model: {}, ...over})

const owner = {username: 'bob', roles: []}
const anotherUser = {username: 'alice', roles: []}
const administrator = {username: 'root', roles: ['application_admin']}

const MOSAIC_VERSION = currentVersionForType('MOSAIC')
