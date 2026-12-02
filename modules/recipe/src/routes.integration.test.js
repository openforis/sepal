import assert from 'node:assert/strict'
import {after, before, beforeEach, describe, test} from 'node:test'
import {gzipSync} from 'node:zlib'

import * as httpServer from '#sepal/httpServer'

import {createRequireAuth} from './currentUser.js'
import {createRoutes, MAX_RECIPE_BYTES} from './routes.js'

const A_RECIPE_ID = 'a-recipe'
const A_FOLDER_ID = 'a-folder'
const DESTINATION_FOLDER_ID = 'destination-folder'

let server
let baseUrl

const service = recipeServiceSpy()

before(async () => {
    server = await httpServer.start({
        port: 0,
        routes: createRoutes({
            recipeService: service,
            requireAuth: createRequireAuth({log: {warn: () => {}}})
        }),
        metricsMiddleware: async (_ctx, next) => await next()
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(() => new Promise(resolve => server.close(resolve)))

beforeEach(() => service.reset())

describe('authentication', () => {
    test('refuses a request without the sepal-user header', async () => {
        const response = await GET('/', {headers: {}})

        assert.equal(response.status, 401)
        assert.equal(service.reached, false)
    })

    test('passes the authenticated user to the service as the principal', async () => {
        await GET('/')

        assert.deepEqual(service.listRecipesCommand, {principal: authenticatedUser})
    })
})

describe('route precedence', () => {
    // `/folder` must not be matched by `/:id` and read as a recipe called "folder".
    test('reads folders rather than a recipe named folder', async () => {
        const folder = aFolder()
        service.folders = [folder]
        service.recipe = aRecipeContent()

        const response = await GET('/folder')

        assert.deepEqual(service.listFoldersCommand, {principal: authenticatedUser})
        assert.equal(service.loadRecipeCommand, null)
        assert.deepEqual(response.body, [folder])
    })

    test('restores rather than loading a recipe named restore', async () => {
        await POST('/restore', {json: {folders: [], recipes: [A_RECIPE_ID]}})

        assert.deepEqual(service.restoreItemsCommand, {
            principal: authenticatedUser, folderIds: [], recipeIds: [A_RECIPE_ID]
        })
        assert.equal(service.saveRecipeCommand, null)
    })

    test('updates a folder rather than moving recipes into one named update', async () => {
        await POST(`/folder/${A_FOLDER_ID}/update`, {json: {name: {from: 'A folder', to: 'Renamed'}}})

        assert.notEqual(service.updateFolderCommand, null)
        assert.equal(service.moveRecipesCommand, null)
    })

    test('saves defaults rather than moving recipes into a folder named defaults', async () => {
        await POST(`/folder/${A_FOLDER_ID}/defaults`, {json: {}})

        assert.notEqual(service.saveFolderDefaultsCommand, null)
        assert.equal(service.moveRecipesCommand, null)
    })

    test('answers 405 to a folder removal by path, as an older tab sends it, removing nothing', async () => {
        const response = await DELETE(`/folder/${A_FOLDER_ID}`, {json: aFolderSeen()})

        assert.equal(response.status, 405)
        assert.equal(service.reached, false)
    })
})

describe('POST /:id', () => {
    test('acknowledges the committed revision', async () => {
        service.saveOutcome = {outcome: 'saved', revision: 4}

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: aRecipeContent()})

        assert.equal(response.status, 200)
        assert.deepEqual(response.body, {revision: service.saveOutcome.revision})
    })

    test('gunzips the request body into the full save command', async () => {
        const content = aRecipeContent({model: {source: 'LANDSAT', bands: ['red', 'nir']}})

        await POST(`/${A_RECIPE_ID}?type=MOSAIC&name=A%20recipe`, {gzip: content})

        assert.deepEqual(service.saveRecipeCommand, {
            principal: authenticatedUser,
            recipe: {id: A_RECIPE_ID, folderId: null, name: 'A recipe', type: 'MOSAIC', content},
            expectedRevision: undefined
        })
    })

    test('reads the expected revision from the query as a number', async () => {
        await POST(`/${A_RECIPE_ID}?type=MOSAIC&expectedRevision=4`, {gzip: aRecipeContent()})

        assert.equal(service.saveRecipeCommand.expectedRevision, 4)
    })

    // Query strings cannot carry null, and an empty value must not become the literal empty string.
    test('turns an empty folder id into no folder at all', async () => {
        await POST(`/${A_RECIPE_ID}?type=MOSAIC&folderId=`, {gzip: aRecipeContent()})

        assert.equal(service.saveRecipeCommand.recipe.folderId, null)
    })

    for (const expectedRevision of ['abc', '0', '1.5', '-1', '']) {
        test(`refuses ${expectedRevision} as an expected revision`, async () => {
            const response = await POST(
                `/${A_RECIPE_ID}?type=MOSAIC&expectedRevision=${expectedRevision}`, {gzip: aRecipeContent()}
            )

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'INVALID_EXPECTED_REVISION'})
            assert.equal(service.reached, false)
        })
    }

    test('refuses an invalid expected revision before reading a body it could not decode', async () => {
        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC&expectedRevision=abc`,
            {gzip: undefined, raw: Buffer.from('not gzip')})

        assert.equal(response.status, 400)
        assert.equal(service.reached, false)
    })

    test('accepts a recipe of exactly the size limit', async () => {
        const content = aRecipeContentOfBytes(MAX_RECIPE_BYTES)

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: content})

        assert.equal(response.status, 200)
        assert.deepEqual(service.saveRecipeCommand.recipe.content, content)
    })

    test('refuses an upload larger than a recipe may be', async () => {
        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {raw: Buffer.alloc(MAX_RECIPE_BYTES + 1)})

        assert.equal(response.status, 413)
        assert.equal(service.reached, false)
    })

    test('refuses a small upload that decompresses beyond the size limit', async () => {
        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`,
            {gzip: aRecipeContentOfBytes(MAX_RECIPE_BYTES + 1)})

        assert.equal(response.status, 413)
        assert.equal(service.reached, false)
    })

    test('reports a conflict as 412, carrying the revision the client should reload', async () => {
        service.saveOutcome = {outcome: 'conflict', currentRevision: 9}

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: aRecipeContent()})

        assert.equal(response.status, 412)
        assert.deepEqual(response.body, {
            code: 'RECIPE_REVISION_CONFLICT', currentRevision: service.saveOutcome.currentRevision
        })
    })

    test('reports a type mismatch as 409', async () => {
        service.saveOutcome = {outcome: 'typeMismatch'}

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: aRecipeContent()})

        assert.equal(response.status, 409)
        assert.deepEqual(response.body, {code: 'RECIPE_TYPE_MISMATCH'})
    })

    test('reports a missing recipe as 404', async () => {
        service.saveOutcome = {outcome: 'notFound'}

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: aRecipeContent()})

        assert.equal(response.status, 404)
    })

    // A duck-typed port has no compiler to catch a renamed outcome, so an unknown one must surface as a
    // server fault rather than a plausible domain response.
    test('reports an unrecognized outcome as 500', async () => {
        service.saveOutcome = {outcome: 'somethingElse'}

        const response = await POST(`/${A_RECIPE_ID}?type=MOSAIC`, {gzip: aRecipeContent()})

        assert.equal(response.status, 500)
    })
})

describe('GET /:id', () => {
    test('returns the recipe as JSON', async () => {
        service.recipe = aLoadedRecipe()

        const response = await GET(`/${A_RECIPE_ID}`)

        assert.deepEqual(
            service.loadRecipeCommand,
            {principal: authenticatedUser, recipeId: A_RECIPE_ID}
        )
        assert.deepEqual(response.body, service.recipe)
    })

    test('forbids caching the revision it carries', async () => {
        service.recipe = aLoadedRecipe()

        const response = await GET(`/${A_RECIPE_ID}`)

        assert.equal(response.headers.get('cache-control'), 'no-store')
    })

    test('reports an unknown recipe as 404', async () => {
        service.recipe = null

        const response = await GET(`/${A_RECIPE_ID}`)

        assert.equal(response.status, 404)
    })
})

describe('GET /', () => {
    test('returns the recipe summaries as JSON', async () => {
        service.recipes = [aRecipeSummary()]

        const response = await GET('/')

        assert.deepEqual(response.body, service.recipes)
    })

    test('forbids caching the revisions it carries', async () => {
        service.recipes = [aRecipeSummary()]

        const response = await GET('/')

        assert.equal(response.headers.get('cache-control'), 'no-store')
    })
})

describe('DELETE /:id', () => {
    test('removes the recipe named in the path and returns what remains', async () => {
        service.recipes = [aRecipeSummary({id: 'to-keep'})]

        const response = await DELETE(`/${A_RECIPE_ID}`)

        assert.deepEqual(service.removeRecipesCommand, {
            principal: authenticatedUser, recipeIds: [A_RECIPE_ID]
        })
        assert.deepEqual(response.body, service.recipes)
    })
})

describe('DELETE /', () => {
    test('removes the folders and recipes of the object body and answers both lists with the removed ids', async () => {
        const folders = [{id: A_FOLDER_ID, name: 'A folder', parentId: null}]
        const recipes = [{id: A_RECIPE_ID, folderId: A_FOLDER_ID}]
        const removedIds = [A_RECIPE_ID]
        service.folders = [aFolder({id: 'to-keep'})]
        service.recipes = [aRecipeSummary({id: 'to-keep'})]
        service.removeItemsOutcome = {outcome: 'removed', removedIds}

        const response = await DELETE('/', {json: {folders, recipes}})

        assert.deepEqual(service.removeItemsCommand, {principal: authenticatedUser, folders, recipes})
        assert.equal(service.removeRecipesCommand, null)
        assert.deepEqual(response.body, {folders: service.folders, recipes: service.recipes, removedIds})
    })

    test('passes bare recipe ids of the object body through', async () => {
        const folders = [{id: A_FOLDER_ID, name: 'A folder', parentId: 'none'}]

        await DELETE('/', {json: {folders, recipes: [A_RECIPE_ID]}})

        assert.deepEqual(service.removeItemsCommand, {principal: authenticatedUser, folders, recipes: [A_RECIPE_ID]})
    })

    for (const {outcome, status, code, extra} of listRefusals({
        changed: {current: {name: 'Renamed elsewhere', parentId: null}},
        notFound: {},
        placementChanged: {recipeIds: [A_RECIPE_ID]}
    })) {
        test(`answers ${status} ${code} when the removal ends in ${outcome}`, async () => {
            service.removeItemsOutcome = {outcome, ...extra}

            const response = await DELETE('/', {json: {folders: [aFolderSeen()], recipes: []}})

            assert.equal(response.status, status)
            assert.deepEqual(response.body, {code, ...extra})
        })
    }

    for (const {description, body} of [
        {description: 'no body', body: undefined},
        {description: 'an object', body: {id: A_RECIPE_ID}},
        {description: 'a list of ids', body: [A_RECIPE_ID]},
        {description: 'a list of placements', body: [{id: A_RECIPE_ID, folderId: null}]},
        {description: 'an object without recipes', body: {folders: []}},
        {description: 'an object without folders', body: {recipes: []}},
        {description: 'a folder without a name', body: {folders: [{id: A_FOLDER_ID, parentId: null}], recipes: []}},
        {description: 'a folder without a parent', body: {folders: [{id: A_FOLDER_ID, name: 'A'}], recipes: []}},
        {
            description: 'recipes mixing ids and placements',
            body: {folders: [], recipes: [A_RECIPE_ID, {id: 'b', folderId: null}]}
        },
        {description: 'recipes that are numbers', body: {folders: [], recipes: [1]}}
    ]) {
        test(`refuses ${description} with 400 REMOVE_INVALID`, async () => {
            const response = await DELETE('/', {json: body})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'REMOVE_INVALID'})
            assert.equal(service.reached, false)
        })
    }
})

describe('POST /restore', () => {
    test('restores the folders and recipes of the body and answers both lists', async () => {
        const body = {folders: ['first-folder'], recipes: ['first', 'second']}
        service.folders = [aFolder()]
        service.recipes = [aRecipeSummary()]

        const response = await POST('/restore', {json: body})

        assert.deepEqual(service.restoreItemsCommand, {
            principal: authenticatedUser, folderIds: body.folders, recipeIds: body.recipes
        })
        assert.deepEqual(response.body, {folders: service.folders, recipes: service.recipes})
    })

    for (const {outcome, status, code} of listRefusals({
        notFound: {}, parentNotFound: {}, nameTaken: {}, folderNotFound: {}
    })) {
        test(`answers ${status} ${code} when the restore ends in ${outcome}`, async () => {
            service.restoreItemsOutcome = {outcome}

            const response = await POST('/restore', {json: {folders: ['a'], recipes: []}})

            assert.equal(response.status, status)
            assert.deepEqual(response.body, {code})
        })
    }

    for (const {description, body} of [
        {description: 'a list of ids', body: [A_RECIPE_ID]},
        {description: 'an object without folders', body: {recipes: []}},
        {description: 'an object without recipes', body: {folders: []}},
        {description: 'folders that are not ids', body: {folders: [{id: 'a'}], recipes: []}},
        {description: 'recipes that are not ids', body: {folders: [], recipes: [1]}}
    ]) {
        test(`refuses ${description} with 400 RESTORE_INVALID`, async () => {
            const response = await POST('/restore', {json: body})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'RESTORE_INVALID'})
            assert.equal(service.reached, false)
        })
    }
})

describe('POST /folder/:id', () => {
    test('moves the recipes in the JSON body to the folder named in the path', async () => {
        const recipes = [{id: A_RECIPE_ID, folderId: A_FOLDER_ID}]
        service.recipes = [aRecipeSummary({folderId: DESTINATION_FOLDER_ID})]

        const response = await POST(`/folder/${DESTINATION_FOLDER_ID}`, {json: {recipes}})

        assert.deepEqual(service.moveRecipesCommand, {
            principal: authenticatedUser, folderId: DESTINATION_FOLDER_ID, recipes
        })
        assert.deepEqual(response.body, service.recipes)
    })

    test('moves to the reserved root id, translating it to no folder at all', async () => {
        const recipes = [{id: A_RECIPE_ID, folderId: null}]

        await POST('/folder/none', {json: {recipes}})

        assert.deepEqual(service.moveRecipesCommand, {
            principal: authenticatedUser, folderId: null, recipes
        })
    })

    test('answers 409 FOLDER_NOT_FOUND when the service reports folderNotFound', async () => {
        service.moveRecipesOutcome = {outcome: 'folderNotFound'}

        const response = await POST(`/folder/${DESTINATION_FOLDER_ID}`, {json: aMove()})

        assert.equal(response.status, 409)
        assert.deepEqual(response.body, {code: 'FOLDER_NOT_FOUND'})
    })

    test('answers 409 with the recipes whose placement changed', async () => {
        service.moveRecipesOutcome = {outcome: 'placementChanged', recipeIds: [A_RECIPE_ID]}

        const response = await POST(`/folder/${DESTINATION_FOLDER_ID}`, {json: aMove()})

        assert.equal(response.status, 409)
        assert.deepEqual(response.body, {code: 'RECIPE_PLACEMENT_CHANGED', recipeIds: [A_RECIPE_ID]})
    })

    for (const {description, body} of [
        {description: 'a bare list of ids', body: [A_RECIPE_ID]},
        {description: 'no recipes', body: {}},
        {description: 'recipes that are ids only', body: {recipes: [A_RECIPE_ID]}},
        {description: 'placements without an id', body: {recipes: [{folderId: null}]}},
        {description: 'a placement whose folder is not an id', body: {recipes: [{id: A_RECIPE_ID, folderId: {}}]}}
    ]) {
        test(`refuses ${description} with 400 MOVE_INVALID`, async () => {
            const response = await POST(`/folder/${DESTINATION_FOLDER_ID}`, {json: body})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'MOVE_INVALID'})
            assert.equal(service.reached, false)
        })
    }
})

describe('POST /folder', () => {
    test('creates the folder in the JSON body and returns the folders', async () => {
        const folder = aFolder()
        service.folders = [folder]

        const response = await POST('/folder', {json: folder})

        assert.deepEqual(service.createFolderCommand, {principal: authenticatedUser, folder})
        assert.deepEqual(response.body, service.folders)
    })

    test('passes the parent through, turning an empty parent into no parent at all', async () => {
        const folder = aFolder({parentId: ''})

        await POST('/folder', {json: folder})

        assert.equal(service.createFolderCommand.folder.parentId, null)
    })

    test('trims the name before creating', async () => {
        const folder = aFolder({name: '  Kenya  '})

        await POST('/folder', {json: folder})

        assert.equal(service.createFolderCommand.folder.name, 'Kenya')
    })

    // Postgres counts the column in characters, and one of these is two UTF-16 code units in JavaScript.
    test('accepts a name as long as the column allows, counting characters as Postgres does', async () => {
        const folder = aFolder({name: '🌍'.repeat(255)})

        const response = await POST('/folder', {json: folder})

        assert.equal(response.status, 200)
        assert.equal(service.createFolderCommand.folder.name, folder.name)
    })

    for (const {description, name} of [
        {description: 'no name', name: undefined},
        {description: 'an empty name', name: ''},
        {description: 'a name of spaces only', name: '   '},
        {description: 'a name that is not text', name: 42},
        {description: 'a name longer than the column', name: 'x'.repeat(256)},
        {description: 'a name holding a slash', name: 'Kenya/Nairobi'}
    ]) {
        test(`refuses ${description} with 400 FOLDER_NAME_INVALID`, async () => {
            const response = await POST('/folder', {json: aFolder({name})})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'FOLDER_NAME_INVALID'})
            assert.equal(service.reached, false)
        })
    }

    test('refuses to create a folder under the reserved root id', async () => {
        const folder = aFolder({id: 'none'})

        const response = await POST('/folder', {json: folder})

        assert.equal(response.status, 400)
        assert.deepEqual(response.body, {code: 'FOLDER_ID_RESERVED'})
        assert.equal(service.reached, false)
    })

    for (const {outcome, code} of [
        {outcome: 'exists', code: 'FOLDER_EXISTS'},
        {outcome: 'parentNotFound', code: 'FOLDER_PARENT_NOT_FOUND'},
        {outcome: 'nameTaken', code: 'FOLDER_NAME_TAKEN'}
    ]) {
        test(`answers 409 ${code} when the service reports ${outcome}`, async () => {
            service.createFolderOutcome = {outcome}

            const response = await POST('/folder', {json: aFolder()})

            assert.equal(response.status, 409)
            assert.deepEqual(response.body, {code})
        })
    }
})

describe('POST /folder/:id/update', () => {
    test('updates the fields in the JSON body and returns the folders', async () => {
        const name = {from: 'A folder', to: 'Renamed'}
        const parentId = {from: null, to: DESTINATION_FOLDER_ID}
        service.folders = [aFolder({name: 'Renamed'})]

        const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: {name, parentId}})

        assert.deepEqual(service.updateFolderCommand, {
            principal: authenticatedUser, folderId: A_FOLDER_ID, name, parentId
        })
        assert.deepEqual(response.body, service.folders)
    })

    test('leaves out a field the body does not carry', async () => {
        const parentId = {from: 'none', to: DESTINATION_FOLDER_ID}

        await POST(`/folder/${A_FOLDER_ID}/update`, {json: {parentId}})

        assert.deepEqual(service.updateFolderCommand, {
            principal: authenticatedUser, folderId: A_FOLDER_ID, name: undefined, parentId
        })
    })

    test('passes the root through as sent, in either direction', async () => {
        const parentId = {from: DESTINATION_FOLDER_ID, to: 'none'}

        await POST(`/folder/${A_FOLDER_ID}/update`, {json: {parentId}})

        assert.deepEqual(service.updateFolderCommand.parentId, parentId)
    })

    test('trims the new name and passes the expected name exactly as sent', async () => {
        await POST(`/folder/${A_FOLDER_ID}/update`, {json: {name: {from: ' Old ', to: '  Kenya  '}}})

        assert.deepEqual(service.updateFolderCommand.name, {from: ' Old ', to: 'Kenya'})
    })

    test('renames a folder whose stored name holds a slash', async () => {
        const name = {from: 'Kenya/Nairobi', to: 'Nairobi'}

        await POST(`/folder/${A_FOLDER_ID}/update`, {json: {name}})

        assert.deepEqual(service.updateFolderCommand.name, name)
    })

    for (const {description, to} of [
        {description: 'an empty new name', to: ''},
        {description: 'a new name of spaces only', to: '   '},
        {description: 'a new name that is not text', to: 42},
        {description: 'a new name longer than the column', to: 'x'.repeat(256)},
        {description: 'a new name holding a slash', to: 'Kenya/Nairobi'}
    ]) {
        test(`refuses ${description} with 400 FOLDER_NAME_INVALID`, async () => {
            const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: {name: {from: 'A folder', to}}})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'FOLDER_NAME_INVALID'})
            assert.equal(service.reached, false)
        })
    }

    for (const {description, body} of [
        {description: 'no field', body: {}},
        {description: 'no body', body: undefined},
        {description: 'fields that are not from and to pairs', body: {name: 'Renamed', parentId: 'x'}},
        {description: 'a field without its from', body: {name: {to: 'Renamed'}}},
        {description: 'a field without its to', body: {parentId: {from: null}}},
        {description: 'a name whose from is not text', body: {name: {from: 42, to: 'Renamed'}}},
        {description: 'a parent whose from is not an id', body: {parentId: {from: 42, to: null}}},
        {description: 'a parent whose to is not an id', body: {parentId: {from: null, to: {}}}},
        {
            description: 'a malformed name beside a valid parent',
            body: {name: 'Renamed', parentId: {from: null, to: DESTINATION_FOLDER_ID}}
        },
        {
            description: 'a null parent beside a valid name',
            body: {name: {from: 'A folder', to: 'Renamed'}, parentId: null}
        }
    ]) {
        test(`refuses ${description} with 400 FOLDER_UPDATE_INVALID`, async () => {
            const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: body})

            assert.equal(response.status, 400)
            assert.deepEqual(response.body, {code: 'FOLDER_UPDATE_INVALID'})
            assert.equal(service.reached, false)
        })
    }

    test('answers 409 with the current values when the folder changed', async () => {
        const current = {name: 'Renamed elsewhere', parentId: null}
        service.updateFolderOutcome = {outcome: 'changed', current}

        const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: aFolderUpdate()})

        assert.equal(response.status, 409)
        assert.deepEqual(response.body, {code: 'FOLDER_CHANGED', current})
    })

    test('answers 404 FOLDER_NOT_FOUND when the folder is gone', async () => {
        service.updateFolderOutcome = {outcome: 'notFound'}

        const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: aFolderUpdate()})

        assert.equal(response.status, 404)
        assert.deepEqual(response.body, {code: 'FOLDER_NOT_FOUND'})
    })

    for (const {outcome, code} of [
        {outcome: 'cycle', code: 'FOLDER_CYCLE'},
        {outcome: 'parentNotFound', code: 'FOLDER_PARENT_NOT_FOUND'},
        {outcome: 'nameTaken', code: 'FOLDER_NAME_TAKEN'}
    ]) {
        test(`answers 409 ${code} when the service reports ${outcome}`, async () => {
            service.updateFolderOutcome = {outcome}

            const response = await POST(`/folder/${A_FOLDER_ID}/update`, {json: aFolderUpdate()})

            assert.equal(response.status, 409)
            assert.deepEqual(response.body, {code})
        })
    }
})

describe('POST /folder/:id/defaults', () => {
    test('saves the defaults in the JSON body and returns the folders', async () => {
        const defaults = {defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'work'}
        service.folders = [aFolder(defaults)]

        const response = await POST(`/folder/${A_FOLDER_ID}/defaults`, {json: defaults})

        assert.deepEqual(service.saveFolderDefaultsCommand, {
            principal: authenticatedUser, folderId: A_FOLDER_ID, defaults
        })
        assert.deepEqual(response.body, service.folders)
    })

    test('answers 404 FOLDER_NOT_FOUND when the folder is gone', async () => {
        service.saveFolderDefaultsOutcome = {outcome: 'notFound'}

        const response = await POST(`/folder/${A_FOLDER_ID}/defaults`, {json: {}})

        assert.equal(response.status, 404)
        assert.deepEqual(response.body, {code: 'FOLDER_NOT_FOUND'})
    })
})

// How the server answers each refusal, for the outcomes a write can end in.
function listRefusals(outcomes) {
    const refusals = {
        changed: {status: 409, code: 'FOLDER_CHANGED'},
        notFound: {status: 404, code: 'FOLDER_NOT_FOUND'},
        placementChanged: {status: 409, code: 'RECIPE_PLACEMENT_CHANGED'},
        parentNotFound: {status: 409, code: 'FOLDER_PARENT_NOT_FOUND'},
        nameTaken: {status: 409, code: 'FOLDER_NAME_TAKEN'},
        folderNotFound: {status: 409, code: 'FOLDER_NOT_FOUND'}
    }
    return Object.entries(outcomes).map(([outcome, extra]) => ({outcome, extra, ...refusals[outcome]}))
}

const GET = (path, options) => send('GET', path, options)
const POST = (path, options) => send('POST', path, options)
const DELETE = (path, options) => send('DELETE', path, options)

const send = async (method, path, {json, gzip, raw, headers = authenticatedHeaders} = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {...headers, ...contentTypeFor({json, gzip, raw})},
        body: bodyFor({json, gzip, raw})
    })
    return {status: response.status, headers: response.headers, body: await decode(response)}
}

const contentTypeFor = ({json, gzip, raw}) => {
    if (json !== undefined) {
        return {'content-type': 'application/json'}
    } else if (gzip !== undefined || raw !== undefined) {
        return {'content-type': 'application/octet-stream'}
    } else {
        return {}
    }
}

const bodyFor = ({json, gzip, raw}) => {
    if (json !== undefined) {
        return JSON.stringify(json)
    } else if (gzip !== undefined) {
        return gzipSync(Buffer.from(JSON.stringify(gzip)))
    } else {
        return raw
    }
}

const decode = async response => {
    const text = await response.text()
    try {
        return JSON.parse(text)
    } catch (_error) {
        return text
    }
}

// Each operation records the command it received, so a test cannot pass when the adapter reaches for a
// different one.
function recipeServiceSpy() {
    const recipeWrites = ['removeRecipes', 'moveRecipes']
    const folderWrites = ['createFolder', 'updateFolder', 'saveFolderDefaults']
    const listWrites = ['removeItems', 'restoreItems']
    const successes = {
        removeRecipes: 'removed', moveRecipes: 'moved', createFolder: 'created', updateFolder: 'updated',
        saveFolderDefaults: 'saved', removeItems: 'removed', restoreItems: 'restored'
    }
    const spy = {
        loadRecipeCommand: null,
        listRecipesCommand: null,
        saveRecipeCommand: null,
        listFoldersCommand: null,
        reached: false,

        recipe: null,
        recipes: [],
        folders: [],
        saveOutcome: {outcome: 'saved', revision: 1},

        reset: () => {
            spy.loadRecipeCommand = null
            spy.listRecipesCommand = null
            spy.saveRecipeCommand = null
            spy.listFoldersCommand = null
            spy.reached = false
            spy.recipe = null
            spy.recipes = []
            spy.folders = []
            spy.saveOutcome = {outcome: 'saved', revision: 1}
            ;[...recipeWrites, ...folderWrites, ...listWrites].forEach(name => {
                spy[`${name}Command`] = null
                spy[`${name}Outcome`] = {outcome: successes[name]}
            })
        },

        loadRecipe: async command => {
            spy.loadRecipeCommand = command
            spy.reached = true
            return spy.recipe
        },
        listRecipes: async command => {
            spy.listRecipesCommand = command
            spy.reached = true
            return spy.recipes
        },
        saveRecipe: async command => {
            spy.saveRecipeCommand = command
            spy.reached = true
            return spy.saveOutcome
        },
        listFolders: async command => {
            spy.listFoldersCommand = command
            spy.reached = true
            return spy.folders
        }
    }
    const write = (name, listNames) => async command => {
        spy[`${name}Command`] = command
        spy.reached = true
        const outcome = spy[`${name}Outcome`]
        return outcome.outcome === successes[name]
            ? {...outcome, ...Object.fromEntries(listNames.map(listName => [listName, spy[listName]]))}
            : outcome
    }
    recipeWrites.forEach(name => {
        spy[name] = write(name, ['recipes'])
    })
    folderWrites.forEach(name => {
        spy[name] = write(name, ['folders'])
    })
    listWrites.forEach(name => {
        spy[name] = write(name, ['folders', 'recipes'])
    })
    spy.reset()
    return spy
}

const aRecipeContent = (over = {}) => ({model: {source: 'LANDSAT'}, ...over})

// A document whose JSON encoding is exactly `bytes` long.
const aRecipeContentOfBytes = bytes => {
    const unpadded = JSON.stringify(aRecipeContent({padding: ''})).length
    return aRecipeContent({padding: 'x'.repeat(bytes - unpadded)})
}

// What a load returns: the stored document with the columns the repository injects.
const aLoadedRecipe = (over = {}) => ({
    ...aRecipeContent(), folderId: A_FOLDER_ID, revision: 4, ...over
})

const aRecipeSummary = (over = {}) => ({
    id: A_RECIPE_ID, folderId: null, name: 'A recipe', type: 'MOSAIC', revision: 1, ...over
})

const aFolder = (over = {}) => ({
    id: A_FOLDER_ID, name: 'A folder', parentId: null,
    defaultAssetFolder: null, defaultWorkspaceFolder: null, ...over
})

const aMove = () => ({recipes: [{id: A_RECIPE_ID, folderId: null}]})

const aFolderUpdate = () => ({name: {from: 'A folder', to: 'Renamed'}})

const aFolderSeen = () => ({id: A_FOLDER_ID, name: 'A folder', parentId: null})

const authenticatedUser = {username: 'bob', roles: []}
const authenticatedHeaders = {'sepal-user': JSON.stringify(authenticatedUser)}
