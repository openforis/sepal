import assert from 'node:assert/strict'
import {join} from 'node:path'
import {after, before, beforeEach, describe, test} from 'node:test'
import {isDeepStrictEqual} from 'node:util'

import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'
import {createTestDb} from '#sepal/testSupport/db/testDb'

import {
    aBranch, aFolder, ANOTHER_OWNER, aRecipe, DESTINATION_FOLDER_ID, OWNER, removeFromList
} from '../test/recipeBuilders.js'
import {FolderRepository} from './folderRepository.js'
import {PlacementRepository} from './placementRepository.js'
import {RecipeRepository} from './recipeRepository.js'

// Mocked SQL cannot prove that the conditional update is atomic under concurrent Postgres writers.

describe('placement repository', () => {
    let testDb
    let recipeRepository
    let folderRepository
    let placementRepository

    before(async () => {
        configureNoLogging()
        testDb = await createTestDb({name: 'placementrepository', migrations: MIGRATIONS_PATH})
        recipeRepository = new RecipeRepository(testDb.db)
        folderRepository = new FolderRepository(testDb.db)
        placementRepository = new PlacementRepository(testDb.db)
    })

    beforeEach(() => testDb.reset())

    after(() => testDb?.remove())

    describe('removeRecipes', () => {
        test('is scoped to the owner', async () => {
            const owned = aRecipe({id: 'owned'})
            const anothers = aRecipe({id: 'another-owners', owner: ANOTHER_OWNER})
            await recipeRepository.saveRecipe(owned)
            await recipeRepository.saveRecipe(anothers)

            const result = await placementRepository.removeRecipes([owned.id, anothers.id], OWNER)

            const ownRecipe = await recipeRepository.findRecipe(owned.id)
            const anothersRecipe = await recipeRepository.findRecipe(anothers.id)
            assert.deepEqual(result, {outcome: 'removed', removedIds: [owned.id]})
            assert.equal(ownRecipe, null)
            assert.notEqual(anothersRecipe, null)
        })

        test('leaves a hidden recipe alone and does not name it', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            const hidden = await storedRecipe({id: 'hidden', folderId: deep.id})
            await removeFromList(placementRepository, gone)

            const result = await placementRepository.removeRecipes([hidden.id], OWNER)

            assert.deepEqual(result, {outcome: 'removed', removedIds: []})
            assert.equal((await storedRow(hidden.id)).removed, false)
        })

        test('names only the recipes it removed, leaving out one removed before', async () => {
            const removedBefore = aRecipe({id: 'removed-before'})
            const listed = aRecipe({id: 'listed'})
            await recipeRepository.saveRecipe(removedBefore)
            await recipeRepository.saveRecipe(listed)
            await placementRepository.removeRecipes([removedBefore.id], OWNER)

            const result = await placementRepository.removeRecipes([removedBefore.id, listed.id], OWNER)

            assert.deepEqual(result, {outcome: 'removed', removedIds: [listed.id]})
            assert.deepEqual(await recipeRepository.listRecipes(OWNER), [])
        })
    })

    describe('moveRecipes', () => {
        test('moves the recipes into a folder their owner has', async () => {
            const destination = aFolder({id: DESTINATION_FOLDER_ID, name: 'Destination'})
            await folderRepository.createFolder(destination)
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: destination.id, recipes: [{id: recipe.id, folderId: null}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'moved'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, destination.id)
        })

        test('refuses a hidden destination', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)
            const recipe = await storedRecipe()

            const result = await placementRepository.moveRecipes({
                folderId: deep.id, recipes: [{id: recipe.id, folderId: null}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'folderNotFound'})
            assert.equal((await storedRow(recipe.id)).folderId, null)
        })

        test('refuses to move a hidden recipe', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            const destination = await storedFolder({id: 'elsewhere', name: 'Elsewhere'})
            const hidden = await storedRecipe({folderId: deep.id})
            await removeFromList(placementRepository, gone)

            const result = await placementRepository.moveRecipes({
                folderId: destination.id, recipes: [{id: hidden.id, folderId: deep.id}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'placementChanged', recipeIds: [hidden.id]})
            assert.equal((await storedRow(hidden.id)).folderId, deep.id)
        })

        test('moves the recipes to the root', async () => {
            const folder = aFolder()
            await folderRepository.createFolder(folder)
            const recipe = aRecipe({folderId: folder.id})
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: null, recipes: [{id: recipe.id, folderId: folder.id}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'moved'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, null)
        })

        test('refuses a destination that does not exist, moving nothing', async () => {
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: 'removed-folder', recipes: [{id: recipe.id, folderId: null}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'folderNotFound'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, recipe.folderId)
        })

        test('refuses a destination another user owns, moving nothing', async () => {
            const foreign = aFolder({owner: ANOTHER_OWNER})
            await folderRepository.createFolder(foreign)
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: foreign.id, recipes: [{id: recipe.id, folderId: null}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'folderNotFound'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, recipe.folderId)
        })

        test('moves only when every recipe is where the tab believes, and moves nothing otherwise', async () => {
            const origin = await storedFolder()
            const elsewhere = await storedFolder({id: 'elsewhere', name: 'Elsewhere'})
            const destination = await storedFolder({id: DESTINATION_FOLDER_ID, name: 'Destination'})
            const stayed = aRecipe({id: 'stayed', folderId: origin.id})
            const moved = aRecipe({id: 'moved', folderId: origin.id})
            await recipeRepository.saveRecipe(stayed)
            await recipeRepository.saveRecipe(moved)
            await placementRepository.moveRecipes({
                folderId: elsewhere.id, recipes: [{id: moved.id, folderId: origin.id}], owner: OWNER
            })

            const result = await placementRepository.moveRecipes({
                folderId: destination.id,
                recipes: [{id: stayed.id, folderId: origin.id}, {id: moved.id, folderId: origin.id}],
                owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'placementChanged', recipeIds: [moved.id]})
            assert.equal((await recipeRepository.findRecipe(stayed.id)).recipe.folderId, origin.id)
            assert.equal((await recipeRepository.findRecipe(moved.id)).recipe.folderId, elsewhere.id)
        })

        test('counts a move into the folder a recipe is already in as moved', async () => {
            const folder = await storedFolder()
            const recipe = aRecipe({folderId: folder.id})
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: folder.id, recipes: [{id: recipe.id, folderId: folder.id}], owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'moved'})
        })

        test('counts a recipe sent twice once', async () => {
            const destination = await storedFolder()
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)

            const result = await placementRepository.moveRecipes({
                folderId: destination.id,
                recipes: [{id: recipe.id, folderId: null}, {id: recipe.id, folderId: null}],
                owner: OWNER
            })

            assert.deepEqual(result, {outcome: 'moved'})
        })

        test('reports a removed or another user\'s recipe as changed', async () => {
            const destination = await storedFolder()
            const removed = aRecipe({id: 'removed'})
            const foreign = aRecipe({id: 'foreign', owner: ANOTHER_OWNER})
            await recipeRepository.saveRecipe(removed)
            await recipeRepository.saveRecipe(foreign)
            await placementRepository.removeRecipes([removed.id], OWNER)

            const result = await placementRepository.moveRecipes({
                folderId: destination.id,
                recipes: [{id: removed.id, folderId: null}, {id: foreign.id, folderId: null}],
                owner: OWNER
            })

            assert.equal(result.outcome, 'placementChanged')
            assert.deepEqual([...result.recipeIds].sort(), [foreign.id, removed.id])
        })

        test('leaves the revision alone when moving, removing and restoring', async () => {
            const destination = await storedFolder()
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const moved = await placementRepository.moveRecipes({
                folderId: destination.id, recipes: [{id: recipe.id, folderId: null}], owner: OWNER
            })
            const afterMove = await storedRow(recipe.id)
            const removedAsPlaced = await placementRepository.removeItems({
                owner: OWNER, folders: [], recipes: [{id: recipe.id, folderId: destination.id}]
            })
            const afterRemovalAsPlaced = await storedRow(recipe.id)
            const restored = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [], recipeIds: [recipe.id]
            })
            const afterRestore = await storedRow(recipe.id)
            const removed = await placementRepository.removeRecipes([recipe.id], OWNER)
            const afterRemoval = await storedRow(recipe.id)

            assert.deepEqual(moved, {outcome: 'moved'})
            assert.deepEqual(removedAsPlaced, {outcome: 'removed', removedIds: [recipe.id]})
            assert.deepEqual(restored, {outcome: 'restored'})
            assert.deepEqual(removed, {outcome: 'removed', removedIds: [recipe.id]})
            assert.deepEqual(
                [afterMove, afterRemovalAsPlaced, afterRestore, afterRemoval]
                    .map(({folderId, removed, revision}) => ({folderId, removed, revision})),
                [
                    {folderId: destination.id, removed: false, revision},
                    {folderId: destination.id, removed: true, revision},
                    {folderId: destination.id, removed: false, revision},
                    {folderId: destination.id, removed: true, revision}
                ]
            )
            assert.deepEqual(afterRemoval.contents, recipe.content)
        })
    })

    describe('removeItems', () => {
        test('hides a folder that holds folders and recipes, at every depth', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})
            await storedRecipe({id: 'in-top', folderId: top.id})
            await storedRecipe({id: 'in-sub', folderId: sub.id})
            const outside = await storedRecipe({id: 'outside'})

            const result = await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})

            assert.deepEqual(result, {outcome: 'removed', removedIds: []})
            assert.deepEqual(await listed(), {folders: [], recipes: idsOf(outside)})
        })

        test('refuses a folder whose name or parent changed, and changes nothing', async () => {
            const parent = await storedFolder({id: 'parent', name: 'Parent'})
            const folder = await storedFolder({name: 'Kenya', parentId: parent.id})
            const recipe = await storedRecipe()

            const renamed = await placementRepository.removeItems({
                owner: OWNER, folders: [{...asSeen(folder), name: 'Old'}], recipes: [recipe.id]
            })
            const moved = await placementRepository.removeItems({
                owner: OWNER, folders: [{...asSeen(folder), parentId: null}], recipes: [{id: recipe.id, folderId: null}]
            })

            const current = {name: folder.name, parentId: parent.id}
            assert.deepEqual([renamed, moved], [{outcome: 'changed', current}, {outcome: 'changed', current}])
            assert.deepEqual(await listed(), {folders: idsOf(parent, folder), recipes: idsOf(recipe)})
        })

        test('refuses a folder already removed or hidden', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})

            const removed = await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})
            const hidden = await placementRepository.removeItems({owner: OWNER, folders: [asSeen(sub)], recipes: []})

            assert.deepEqual([removed, hidden], [{outcome: 'notFound'}, {outcome: 'notFound'}])
        })

        test('answers notFound for a folder that changed below another folder of the same request', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})

            const result = await placementRepository.removeItems({
                owner: OWNER, folders: [asSeen(top), {...asSeen(sub), name: 'Old'}], recipes: []
            })

            assert.deepEqual(result, {outcome: 'notFound'})
            assert.deepEqual(await listed(), {folders: idsOf(top, sub), recipes: []})
        })

        test('refuses a foreign folder', async () => {
            const foreign = await storedFolder({owner: ANOTHER_OWNER})
            const held = await storedRecipe({owner: ANOTHER_OWNER, folderId: foreign.id})

            const result = await placementRepository.removeItems({owner: OWNER, folders: [asSeen(foreign)], recipes: []})

            assert.deepEqual(result, {outcome: 'notFound'})
            assert.deepEqual(await listed(ANOTHER_OWNER), {folders: idsOf(foreign), recipes: idsOf(held)})
        })

        test('removes bare-id recipes that are there and names only those', async () => {
            const hiding = await storedFolder({id: 'hiding', name: 'Hiding'})
            const there = await storedRecipe({id: 'there'})
            const removedBefore = await storedRecipe({id: 'removed-before'})
            const hidden = await storedRecipe({id: 'hidden', folderId: hiding.id})
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(hiding)], recipes: [removedBefore.id]})

            const result = await placementRepository.removeItems({
                owner: OWNER, folders: [], recipes: [there.id, removedBefore.id, hidden.id]
            })

            assert.deepEqual(result, {outcome: 'removed', removedIds: [there.id]})
            assert.equal((await storedRow(hidden.id)).removed, false)
        })

        test('refuses placed recipes moved since, and changes nothing', async () => {
            const folder = await storedFolder()
            const elsewhere = await storedFolder({id: 'elsewhere', name: 'Elsewhere'})
            const stayed = await storedRecipe({id: 'stayed'})
            const moved = await storedRecipe({id: 'moved'})
            await placementRepository.moveRecipes({
                folderId: elsewhere.id, recipes: [{id: moved.id, folderId: null}], owner: OWNER
            })

            const result = await placementRepository.removeItems({
                owner: OWNER,
                folders: [asSeen(folder)],
                recipes: [{id: stayed.id, folderId: null}, {id: moved.id, folderId: null}]
            })

            assert.deepEqual(result, {outcome: 'placementChanged', recipeIds: [moved.id]})
            assert.deepEqual(await listed(), {folders: idsOf(folder, elsewhere), recipes: idsOf(stayed, moved)})
        })

        test('keeps a recipe added below the folder after its removal hidden', async () => {
            const folder = await storedFolder()
            const added = await storedRecipe()
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(folder)], recipes: []})
            await placeByRace(added.id, folder.id)

            const result = await listed()

            assert.deepEqual(result, {folders: [], recipes: []})
        })
    })

    describe('restoreItems', () => {
        test('leaves another user\'s removed recipe removed', async () => {
            const anothers = aRecipe({owner: ANOTHER_OWNER})
            await recipeRepository.saveRecipe(anothers)
            await placementRepository.removeRecipes([anothers.id], ANOTHER_OWNER)

            const result = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [], recipeIds: [anothers.id]
            })

            assert.deepEqual(result, {outcome: 'restored'})
            assert.deepEqual(await recipeRepository.listRecipes(ANOTHER_OWNER), [])
        })

        test('brings a removed folder back with everything below it, as it was', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})
            await storedRecipe({id: 'in-top', folderId: top.id})
            await storedRecipe({id: 'in-sub', folderId: sub.id})
            const before = await lists()
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})

            const result = await placementRepository.restoreItems({owner: OWNER, folderIds: [top.id], recipeIds: []})

            assert.deepEqual(result, {outcome: 'restored'})
            assert.deepEqual(await lists(), before)
        })

        test('brings back a recipe added to the branch while it was removed', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})
            const added = await storedRecipe()
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})
            await placeByRace(added.id, sub.id)

            const result = await placementRepository.restoreItems({owner: OWNER, folderIds: [top.id], recipeIds: []})

            assert.deepEqual(result, {outcome: 'restored'})
            assert.deepEqual(await listed(), {folders: idsOf(top, sub), recipes: idsOf(added)})
            assert.equal((await recipeRepository.findRecipe(added.id)).recipe.folderId, sub.id)
        })

        test('refuses a folder that is not marked', async () => {
            const listedFolder = await storedFolder()
            const foreign = await storedFolder({id: 'foreign', name: 'Foreign', owner: ANOTHER_OWNER})
            await placementRepository.removeItems({owner: ANOTHER_OWNER, folders: [asSeen(foreign)], recipes: []})

            const notMarked = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [listedFolder.id], recipeIds: []
            })
            const notOwned = await placementRepository.restoreItems({owner: OWNER, folderIds: [foreign.id], recipeIds: []})

            assert.deepEqual([notMarked, notOwned], [{outcome: 'notFound'}, {outcome: 'notFound'}])
            assert.deepEqual(await listed(ANOTHER_OWNER), {folders: [], recipes: []})
        })

        test('refuses when a visible sibling took the name, ignoring case', async () => {
            const kenya = await storedFolder({id: 'kenya', name: 'Kenya'})
            const recipe = await storedRecipe({folderId: kenya.id})
            await removeFromList(placementRepository, kenya)
            const taker = await storedFolder({id: 'new-kenya', name: 'kenya'})

            const result = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [kenya.id], recipeIds: []
            })

            assert.deepEqual(result, {outcome: 'nameTaken'})
            assert.deepEqual(await listed(), {folders: idsOf(taker), recipes: []})
        })

        test('refuses two sibling folders restored together under one name', async () => {
            const first = await storedFolder({id: 'first', name: 'Kenya'})
            await removeFromList(placementRepository, first)
            const second = await storedFolder({id: 'second', name: 'Kenya'})
            await removeFromList(placementRepository, second)

            const result = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [first.id, second.id], recipeIds: []
            })

            assert.deepEqual(result, {outcome: 'nameTaken'})
            assert.deepEqual(await listed(), {folders: [], recipes: []})
        })

        test('refuses when the parent is hidden', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const sub = await storedFolder({id: 'sub', name: 'Sub', parentId: top.id})
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(sub)], recipes: []})
            await placementRepository.removeItems({owner: OWNER, folders: [asSeen(top)], recipes: []})

            const result = await placementRepository.restoreItems({owner: OWNER, folderIds: [sub.id], recipeIds: []})

            assert.deepEqual(result, {outcome: 'parentNotFound'})
        })

        test('refuses a recipe whose folder stays hidden', async () => {
            const holder = await storedFolder({id: 'holder', name: 'Holder'})
            const other = await storedFolder({id: 'other', name: 'Other'})
            const held = await storedRecipe({folderId: holder.id})
            await placementRepository.removeItems({
                owner: OWNER, folders: [asSeen(holder), asSeen(other)], recipes: [held.id]
            })

            const result = await placementRepository.restoreItems({
                owner: OWNER, folderIds: [other.id], recipeIds: [held.id]
            })

            assert.deepEqual(result, {outcome: 'folderNotFound'})
            assert.deepEqual(await listed(), {folders: [], recipes: []})
        })

        test('skips a recipe that is not removed', async () => {
            const recipe = await storedRecipe()
            const before = await lists()

            const result = await placementRepository.restoreItems({owner: OWNER, folderIds: [], recipeIds: [recipe.id]})

            assert.deepEqual(result, {outcome: 'restored'})
            assert.deepEqual(await lists(), before)
        })
    })

    describe('writers running at the same time', () => {
        let concurrent
        let concurrentRecipeRepository
        let concurrentFolderRepository
        let concurrentPlacementRepository

        before(async () => {
            concurrent = await createTestDb({
                name: 'placementrepositoryconcurrent', migrations: MIGRATIONS_PATH, connections: COMPETING_WRITERS
            })
            concurrentRecipeRepository = new RecipeRepository(concurrent.db)
            concurrentFolderRepository = new FolderRepository(concurrent.db)
            concurrentPlacementRepository = new PlacementRepository(concurrent.db)
        })

        beforeEach(() => concurrent.reset())

        after(() => concurrent?.remove())

        test('lets one of two moves of a recipe from the same folder win when sent at once', async () => {
            const origin = aFolder()
            const destinations = [aFolder({id: 'first', name: 'First'}), aFolder({id: 'second', name: 'Second'})]
            await concurrentFolderRepository.createFolder(origin)
            for (const destination of destinations) {
                await concurrentFolderRepository.createFolder(destination)
            }
            const recipe = aRecipe({folderId: origin.id})
            await concurrentRecipeRepository.saveRecipe(recipe)

            const results = await Promise.all(destinations.map(destination =>
                concurrentPlacementRepository.moveRecipes({
                    folderId: destination.id, recipes: [{id: recipe.id, folderId: origin.id}], owner: OWNER
                })
            ))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['moved', 'placementChanged'])
            const winner = destinations[results.findIndex(({outcome}) => outcome === 'moved')]
            const stored = await concurrentRecipeRepository.findRecipe(recipe.id)
            assert.equal(stored.recipe.folderId, winner.id)
        })

        test('lets one of two removals of the same folder win when sent at once', async () => {
            const folder = aFolder()
            await concurrentFolderRepository.createFolder(folder)
            const seen = {id: folder.id, name: folder.name, parentId: null}

            const results = await Promise.all([seen, seen].map(() =>
                concurrentPlacementRepository.removeItems({owner: OWNER, folders: [seen], recipes: []})
            ))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['notFound', 'removed'])
        })

        test('keeps sibling names apart when a restore and a create of the same name are sent at once', async () => {
            const removed = aFolder({id: 'removed', name: 'Kenya'})
            await concurrentFolderRepository.createFolder(removed)
            await removeFromList(concurrentPlacementRepository, removed)

            const [restore, create] = await Promise.all([
                concurrentPlacementRepository.restoreItems({owner: OWNER, folderIds: [removed.id], recipeIds: []}),
                concurrentFolderRepository.createFolder(aFolder({id: 'created', name: removed.name}))
            ])

            const ids = (await concurrentFolderRepository.listFolders(OWNER)).map(({id}) => id)
            const ended = {restore: restore.outcome, create: create.outcome, ids}
            const restoreFirst = {restore: 'restored', create: 'nameTaken', ids: ['removed']}
            const createFirst = {restore: 'nameTaken', create: 'created', ids: ['created']}
            assert.ok(
                [restoreFirst, createFirst].some(allowed => isDeepStrictEqual(ended, allowed)), JSON.stringify(ended)
            )
        })
    })

    // Only a race puts a recipe into a removed branch: a create that checked the folder before the removal
    // committed, and inserted after it.
    const placeByRace = (recipeId, folderId) =>
        testDb.query('UPDATE recipe SET folder_id = $1 WHERE id = $2', [folderId, recipeId])

    // Only for the stored-row invariants: a public read injects placement and revision, so it cannot show
    // whether a submitted one reached the column, and it hides a removed recipe altogether.
    const storedRow = async id => {
        const {rows: [row]} = await testDb.query(
            'SELECT folder_id, removed, revision, contents FROM recipe WHERE id = $1', [id]
        )
        return {
            folderId: row.folder_id,
            removed: row.removed,
            revision: row.revision,
            contents: row.contents
        }
    }

    const storedFolder = async (over = {}) => {
        const folder = aFolder(over)
        await folderRepository.createFolder(folder)
        return {id: folder.id, name: folder.name.trim(), username: folder.owner, parentId: folder.parentId ?? null,
            defaultAssetFolder: null, defaultWorkspaceFolder: null}
    }

    const storedRecipe = async (over = {}) => {
        const recipe = aRecipe(over)
        await recipeRepository.saveRecipe(recipe)
        return recipe
    }

    const asSeen = ({id, name, parentId}) => ({id, name, parentId})

    const lists = async (owner = OWNER) => ({
        folders: await folderRepository.listFolders(owner),
        recipes: await recipeRepository.listRecipes(owner)
    })

    const listed = async (owner = OWNER) => {
        const {folders, recipes} = await lists(owner)
        return {folders: idsOf(...folders), recipes: idsOf(...recipes)}
    }

    const idsOf = (...items) => items.map(({id}) => id).sort()

    // Enough connections for every writer the concurrency scenarios start at once; queueing stays off, so
    // one more acquisition than this would fail rather than wait.
    const COMPETING_WRITERS = 5

    const MIGRATIONS_PATH = join(dirName(import.meta.url), '../migrations')
})
