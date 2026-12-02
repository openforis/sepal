import assert from 'node:assert/strict'
import {join} from 'node:path'
import {after, before, beforeEach, describe, test} from 'node:test'

import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'
import {createTestDb} from '#sepal/testSupport/db/testDb'

import {
    A_RECIPE_ID, aBranch, aFolder, ANOTHER_OWNER, aRecipe, aRecipeContent, DESTINATION_FOLDER_ID, OUTDATED_TYPE_VERSION,
    OWNER, removeFromList
} from '../test/recipeBuilders.js'
import {FolderRepository} from './folderRepository.js'
import {PlacementRepository} from './placementRepository.js'
import {RecipeRepository} from './recipeRepository.js'

// Mocked SQL cannot prove that the conditional update is atomic under concurrent Postgres writers.

describe('recipe repository', () => {
    let testDb
    let recipeRepository
    let folderRepository
    let placementRepository

    before(async () => {
        configureNoLogging()
        testDb = await createTestDb({name: 'reciperepository', migrations: MIGRATIONS_PATH})
        recipeRepository = new RecipeRepository(testDb.db)
        folderRepository = new FolderRepository(testDb.db)
        placementRepository = new PlacementRepository(testDb.db)
    })

    beforeEach(() => testDb.reset())

    after(() => testDb?.remove())

    describe('saveRecipe', () => {
        test('reports renamed only when a save changed the name', async () => {
            const recipe = aRecipe({name: 'Original'})
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const kept = await recipeRepository.saveRecipe({...recipe, expectedRevision: revision})
            const renamed = await recipeRepository.saveRecipe({...recipe, name: 'Renamed', expectedRevision: revision + 1})

            assert.equal(kept.renamed, false)
            assert.equal(renamed.renamed, true)
        })

        test('stores a lowercase owner and accepts an update using another spelling of its case', async () => {
            const recipe = aRecipe({owner: 'Alice'})
            const {revision} = await recipeRepository.saveRecipe(recipe)
            const created = await recipeRepository.findRecipe(recipe.id)
            const updated = {...recipe, owner: 'ALICE', expectedRevision: revision, content: aRecipeContent({updated: true})}

            const result = await recipeRepository.saveRecipe(updated)

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(created.owner, 'alice')
            assert.deepEqual(result, {outcome: 'saved', revision: revision + 1, renamed: false})
            assert.deepEqual(found, {
                owner: 'alice', recipe: {...updated.content, folderId: recipe.folderId, revision: revision + 1}
            })
        })

        for (const {outcome, ...change} of [
            {expectedRevision: null, outcome: 'conflict'},
            {expectedRevision: 0, outcome: 'conflict'},
            {expectedRevision: 1, type: 'CLASSIFICATION', outcome: 'typeMismatch'}
        ]) {
            test(
                `reports ${outcome} instead of hiding a recipe from its mixed-case owner`,
                async () => {
                    const recipe = aRecipe({owner: 'Alice'})
                    const {revision} = await recipeRepository.saveRecipe(recipe)

                    const result = await recipeRepository.saveRecipe({...recipe, ...change, owner: 'ALICE'})

                    assert.deepEqual(result, {outcome, currentRevision: revision})
                    const found = await recipeRepository.findRecipe(recipe.id)
                    assert.deepEqual(found.recipe, {...recipe.content, folderId: recipe.folderId, revision})
                }
            )
        }

        test('creates at column revision 1, storing the content it was given', async () => {
            const recipe = aRecipe()

            const result = await recipeRepository.saveRecipe(recipe)

            assert.deepEqual(result, {outcome: 'saved', revision: 1})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.deepEqual(
                found,
                {owner: recipe.owner, recipe: {...recipe.content, folderId: recipe.folderId, revision: 1}}
            )
        })

        // A client may echo back the placement and revision a load injected; neither may reach the column.
        test('strips server metadata a client echoed back when creating', async () => {
            const content = aRecipeContent()
            const recipe = aRecipe({content: {...content, revision: 97, folderId: 'echoed-folder'}})

            await recipeRepository.saveRecipe(recipe)

            const stored = await storedRow(recipe.id)
            assert.deepEqual(stored.contents, content)
        })

        test('strips server metadata a client echoed back when updating', async () => {
            const content = aRecipeContent({updated: true})
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            const updatedRecipe = aRecipe({
                expectedRevision: revision, content: {...content, revision: 97, folderId: 'echoed-folder'}
            })

            await recipeRepository.saveRecipe(updatedRecipe)

            const stored = await storedRow(recipe.id)
            assert.deepEqual(stored.contents, content)
        })

        for (const [content] of [['a string'], [[1, 2]]]) {
            test(`refuses ${content}, which is not a recipe object`, async () => {
                const notAnObject = recipeRepository.saveRecipe(aRecipe({content}))

                await assert.rejects(notAnObject, /JSON object/)
            })
        }

        test('advances the column exactly once on a matching update', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            const updatedRecipe = aRecipe({expectedRevision: revision, content: aRecipeContent({updated: true})})

            const result = await recipeRepository.saveRecipe(updatedRecipe)

            assert.deepEqual(result, {outcome: 'saved', revision: revision + 1, renamed: false})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.deepEqual(
                found.recipe,
                {...updatedRecipe.content, folderId: recipe.folderId, revision: revision + 1}
            )
        })

        test('changes neither the contents nor the column on a stale update', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await recipeRepository.saveRecipe(aRecipe({expectedRevision: revision, content: aRecipeContent({generation: 2})}))
            const staleRecipe = aRecipe({expectedRevision: revision, content: aRecipeContent({generation: 3})})
            const before = await recipeRepository.findRecipe(recipe.id)

            const result = await recipeRepository.saveRecipe(staleRecipe)

            assert.deepEqual(result, {outcome: 'conflict', currentRevision: revision + 1})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.deepEqual(found, before)
        })

        test('reports a create against an existing id as a conflict, so a lost acknowledgement is recoverable', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const result = await recipeRepository.saveRecipe(recipe)

            assert.deepEqual(result, {outcome: 'conflict', currentRevision: revision})
        })

        test('reports a foreign recipe as missing, and leaves it alone', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            const foreignRecipe = aRecipe({
                owner: ANOTHER_OWNER, expectedRevision: revision, content: aRecipeContent({foreign: true})
            })

            const result = await recipeRepository.saveRecipe(foreignRecipe)

            assert.deepEqual(result, {outcome: 'notFound'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.deepEqual(found.recipe, {...recipe.content, folderId: recipe.folderId, revision})
        })

        test('can never resurrect a removed recipe', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await placementRepository.removeRecipes([recipe.id], OWNER)

            const result = await recipeRepository.saveRecipe(
                aRecipe({expectedRevision: revision, content: aRecipeContent({resurrected: true})})
            )

            assert.deepEqual(result, {outcome: 'notFound'})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found, null)
        })

        test('rejects a type change on an existing id distinctly', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const result = await recipeRepository.saveRecipe(
                aRecipe({expectedRevision: revision, type: 'CLASSIFICATION'})
            )

            assert.deepEqual(result, {outcome: 'typeMismatch', currentRevision: revision})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.revision, revision)
        })

        // A retry at the unchanged revision must not write stale folder placement back.
        test('leaves the folder alone, so a retry after a move cannot undo it', async () => {
            const original = aFolder()
            const destination = aFolder({id: DESTINATION_FOLDER_ID, name: 'Destination'})
            await folderRepository.createFolder(original)
            await folderRepository.createFolder(destination)
            const recipe = aRecipe({folderId: original.id})
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await placementRepository.moveRecipes({
                folderId: destination.id, recipes: [{id: recipe.id, folderId: recipe.folderId}], owner: OWNER
            })

            await recipeRepository.saveRecipe({
                ...recipe, expectedRevision: revision, content: aRecipeContent({retried: true})
            })

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, destination.id)
        })

        test('places a new recipe in a folder its owner has', async () => {
            const folder = aFolder()
            await folderRepository.createFolder(folder)
            const recipe = aRecipe({folderId: folder.id})

            await recipeRepository.saveRecipe(recipe)

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, folder.id)
        })

        // The tree shows a recipe only in a folder that exists or at the root; anywhere else it would vanish.
        test('places a new recipe at the root when its folder does not exist, and still saves it', async () => {
            const recipe = aRecipe({folderId: 'removed-folder'})

            const result = await recipeRepository.saveRecipe(recipe)

            assert.deepEqual(result, {outcome: 'saved', revision: 1})
            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, null)
        })

        test('places a new recipe at the root when its folder is another user\'s', async () => {
            const foreign = aFolder({owner: ANOTHER_OWNER})
            await folderRepository.createFolder(foreign)
            const recipe = aRecipe({folderId: foreign.id})

            await recipeRepository.saveRecipe(recipe)

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found.recipe.folderId, null)
        })

        test('answers notFound, not conflict, for a recipe below a removed folder', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            const recipe = aRecipe({folderId: deep.id})
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await removeFromList(placementRepository, gone)

            const result = await recipeRepository.saveRecipe(
                aRecipe({folderId: deep.id, expectedRevision: revision, content: aRecipeContent({edited: true})})
            )

            assert.deepEqual(result, {outcome: 'notFound'})
            const row = await storedRow(recipe.id)
            assert.deepEqual([row.revision, row.contents], [revision, recipe.content])
        })

        test('puts a new recipe aimed at a hidden folder at the root', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)
            const recipe = aRecipe({folderId: deep.id})

            const result = await recipeRepository.saveRecipe(recipe)

            assert.deepEqual(result, {outcome: 'saved', revision: 1})
            assert.equal((await recipeRepository.findRecipe(recipe.id)).recipe.folderId, null)
        })
    })

    describe('findRecipe', () => {
        test('answers null for a recipe below a removed folder', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            const recipe = aRecipe({folderId: deep.id})
            await recipeRepository.saveRecipe(recipe)
            await removeFromList(placementRepository, gone)

            const found = await recipeRepository.findRecipe(recipe.id)

            assert.equal(found, null)
        })

        test('carries ownership beside the recipe', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const found = await recipeRepository.findRecipe(recipe.id)

            assert.deepEqual(found, {
                owner: recipe.owner,
                recipe: {...recipe.content, folderId: recipe.folderId, revision}
            })
        })

        test('reports a removed recipe as absent', async () => {
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)
            await placementRepository.removeRecipes([recipe.id], OWNER)

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.equal(found, null)
        })

        // Documents stored before placement and revision were stripped must lose to the columns.
        test('injects the columns, whatever a legacy document held', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await storeLegacyDocument(recipe.id, {
                ...recipe.content, revision: 97, folderId: 'echoed-folder', projectId: 'a-folder-by-its-old-name'
            })

            const found = await recipeRepository.findRecipe(recipe.id)

            assert.deepEqual(found.recipe, {...recipe.content, folderId: recipe.folderId, revision})
        })

        test('injects the new folder after a move, which advances no revision', async () => {
            const destination = aFolder({id: DESTINATION_FOLDER_ID, name: 'Destination'})
            await folderRepository.createFolder(destination)
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            await placementRepository.moveRecipes({
                folderId: destination.id, recipes: [{id: recipe.id, folderId: recipe.folderId}], owner: OWNER
            })

            const found = await recipeRepository.findRecipe(recipe.id)

            assert.deepEqual(found.recipe, {
                ...recipe.content, folderId: destination.id, revision
            })
        })
    })

    describe('listRecipes', () => {
        // Listing must stay cheap: a summary that carried contents would load every stored document.
        test('describes each recipe without its content', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)

            const [summary] = await recipeRepository.listRecipes(OWNER)

            const {creationTime, updateTime, ...rest} = summary
            assert.deepEqual(rest, {id: recipe.id, folderId: recipe.folderId, name: recipe.name, type: recipe.type, revision})
            assert.ok(creationTime instanceof Date)
            assert.ok(updateTime instanceof Date)
        })

        test('is scoped to its owner and excludes removed recipes', async () => {
            const owned = aRecipe({id: 'owned'})
            const removed = aRecipe({id: 'removed'})
            await recipeRepository.saveRecipe(owned)
            await recipeRepository.saveRecipe(aRecipe({id: 'another-owners', owner: ANOTHER_OWNER}))
            await recipeRepository.saveRecipe(removed)
            await placementRepository.removeRecipes([removed.id], OWNER)

            const summaries = await recipeRepository.listRecipes(OWNER)

            assert.deepEqual(summaries.map(({id}) => id), [owned.id])
        })

        test('lists recipes ordered by name regardless of case', async () => {
            for (const name of ['beta', 'Alpha', 'Ähnlich']) {
                await recipeRepository.saveRecipe(aRecipe({id: name, name}))
            }

            const summaries = await recipeRepository.listRecipes(OWNER)

            assert.deepEqual(summaries.map(({name}) => name), ['Ähnlich', 'Alpha', 'beta'])
        })

        test('leaves out the recipes of a folder below a removed one', async () => {
            const top = aFolder({id: 'top', name: 'Top'})
            const removed = aFolder({id: 'removed', name: 'Removed', parentId: top.id})
            const below = aFolder({id: 'below', name: 'Below', parentId: removed.id})
            for (const folder of [top, removed, below]) {
                await folderRepository.createFolder(folder)
            }
            const atRoot = aRecipe({id: 'at-root', name: 'At root'})
            const inTop = aRecipe({id: 'in-top', name: 'In top', folderId: top.id})
            const inRemoved = aRecipe({id: 'in-removed', folderId: removed.id})
            const inBelow = aRecipe({id: 'in-below', folderId: below.id})
            for (const recipe of [atRoot, inTop, inRemoved, inBelow]) {
                await recipeRepository.saveRecipe(recipe)
            }
            await placementRepository.removeItems({
                owner: OWNER, folders: [{id: removed.id, name: removed.name, parentId: removed.parentId}], recipes: []
            })

            const summaries = await recipeRepository.listRecipes(OWNER)

            assert.deepEqual(summaries.map(({id}) => id), [atRoot.id, inTop.id])
        })
    })

    describe('findRecipesToMigrate', () => {
        test('finds recipes of the type below the given version, and only those', async () => {
            const staleRecipe = aRecipe({typeVersion: OUTDATED_TYPE_VERSION})
            const removed = aRecipe({id: 'removed', typeVersion: OUTDATED_TYPE_VERSION})
            await recipeRepository.saveRecipe(staleRecipe)
            await recipeRepository.saveRecipe(aRecipe({id: 'already-current', typeVersion: CURRENT_TYPE_VERSION}))
            await recipeRepository.saveRecipe(aRecipe({
                id: 'another-type', type: 'CLASSIFICATION', typeVersion: OUTDATED_TYPE_VERSION
            }))
            await recipeRepository.saveRecipe(removed)
            await placementRepository.removeRecipes([removed.id], OWNER)

            const found = await recipeRepository.findRecipesToMigrate(staleRecipe.type, CURRENT_TYPE_VERSION)

            assert.deepEqual(found, [{
                id: staleRecipe.id, owner: staleRecipe.owner,
                typeVersion: staleRecipe.typeVersion, content: staleRecipe.content
            }])
        })

        test('still migrates a hidden recipe', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            const recipe = aRecipe({folderId: deep.id})
            await recipeRepository.saveRecipe(recipe)
            await removeFromList(placementRepository, gone)

            const found = await recipeRepository.findRecipesToMigrate(recipe.type, CURRENT_TYPE_VERSION)

            assert.deepEqual(found.map(({id}) => id), [recipe.id])
        })
    })

    describe('saveMigratedRecipe', () => {
        test('rewrites the content and advances the column once', async () => {
            const recipe = aRecipe()
            const {revision} = await recipeRepository.saveRecipe(recipe)
            const migration = aRecipeMigration({content: aRecipeContent({migrated: true})})

            await recipeRepository.saveMigratedRecipe(migration)

            const found = await recipeRepository.findRecipe(recipe.id)
            assert.deepEqual(
                found.recipe,
                {...migration.content, folderId: recipe.folderId, revision: revision + 1}
            )
        })

        test('strips server metadata a migration would otherwise write back', async () => {
            const content = aRecipeContent({migrated: true})
            const recipe = aRecipe()
            await recipeRepository.saveRecipe(recipe)

            await recipeRepository.saveMigratedRecipe(aRecipeMigration({
                content: {...content, revision: 97, folderId: 'echoed-folder'}
            }))

            const stored = await storedRow(recipe.id)
            assert.deepEqual(stored.contents, content)
        })

        test('fails instead of reporting success when it matches no row', async () => {
            const unmatched = recipeRepository.saveMigratedRecipe(aRecipeMigration())

            await assert.rejects(unmatched, error => error.message.includes(A_RECIPE_ID))
        })
    })

    describe('writers running at the same time', () => {
        let concurrent
        let concurrentRecipeRepository

        before(async () => {
            concurrent = await createTestDb({
                name: 'reciperepositoryconcurrent', migrations: MIGRATIONS_PATH, connections: COMPETING_WRITERS
            })
            concurrentRecipeRepository = new RecipeRepository(concurrent.db)
        })

        beforeEach(() => concurrent.reset())

        after(() => concurrent?.remove())

        // Both saves are in flight together; Postgres decides how they interleave. The claim is only that
        // exactly one can win from a given base revision, whichever order it settles on.
        test('lets exactly one of two writers from the same base revision win', async () => {
            const recipe = aRecipe()
            const {revision} = await concurrentRecipeRepository.saveRecipe(recipe)

            const results = await Promise.all([
                concurrentRecipeRepository.saveRecipe(aRecipe({expectedRevision: revision, content: aRecipeContent({writer: 'first'})})),
                concurrentRecipeRepository.saveRecipe(aRecipe({expectedRevision: revision, content: aRecipeContent({writer: 'second'})}))
            ])

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['conflict', 'saved'])
            const stored = await concurrentRecipeRepository.findRecipe(recipe.id)
            assert.equal(stored.recipe.revision, revision + 1)
        })
    })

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
        return {id: folder.id, name: folder.name.trim(), parentId: folder.parentId ?? null}
    }

    const storeLegacyDocument = (id, document) => testDb.query(
        'UPDATE recipe SET contents = $1 WHERE id = $2', [JSON.stringify(document), id]
    )

    const aRecipeMigration = (over = {}) => ({
        id: A_RECIPE_ID, owner: OWNER, typeVersion: CURRENT_TYPE_VERSION, content: aRecipeContent(), ...over
    })

    const CURRENT_TYPE_VERSION = 8

    // Enough connections for every writer the concurrency scenarios start at once; queueing stays off, so
    // one more acquisition than this would fail rather than wait.
    const COMPETING_WRITERS = 5

    const MIGRATIONS_PATH = join(dirName(import.meta.url), '../migrations')
})
