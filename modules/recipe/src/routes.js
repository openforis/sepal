import {promisify} from 'node:util'
import {gunzip} from 'node:zlib'

import {ClientException} from '#sepal/exception'

import {MAX_FOLDER_NAME_CHARACTERS} from './folderTree.js'

// Bounds both the upload and the document it decompresses to, so neither a large body nor a gzip bomb can
// exhaust memory.
export const MAX_RECIPE_BYTES = 100 * 1024 * 1024

const gunzip$ = promisify(gunzip)

// Reserved to mean "no folder" on a move (see modules/gui/src/api/recipe.js): a path segment can
// carry neither null nor empty. Ids are client-generated UUIDs, so this cannot collide by accident,
// and POST /folder (below) refuses to create a folder with this id, so the reservation holds even if
// a client ever sends it literally.
const NO_FOLDER_ID = 'none'

const createRoutes = ({recipeService, requireAuth}) => router => router
    .get('/healthcheck', ctx => {
        ctx.body = {status: 'ok'}
    })
    // Folder routes and `/restore` first so they are not captured by `/:id`; the longer folder paths before
    // `/folder/:id`.
    .post('/folder/:id/update', requireAuth, async ctx => {
        const update = parseFolderUpdate(ctx.request.body)
        if (update === null) {
            ctx.status = 400
            ctx.body = {code: 'FOLDER_UPDATE_INVALID'}
        } else if (update.name === null) {
            ctx.status = 400
            ctx.body = {code: 'FOLDER_NAME_INVALID'}
        } else {
            respondToListChange(ctx, await recipeService.updateFolder({
                principal: principal(ctx), folderId: ctx.params.id, ...update
            }), foldersAnswer)
        }
    })
    .post('/folder/:id/defaults', requireAuth, async ctx => {
        const {defaultAssetFolder, defaultWorkspaceFolder} = ctx.request.body || {}
        respondToListChange(ctx, await recipeService.saveFolderDefaults({
            principal: principal(ctx),
            folderId: ctx.params.id,
            defaults: {defaultAssetFolder, defaultWorkspaceFolder}
        }), foldersAnswer)
    })
    .post('/folder/:id', requireAuth, async ctx => {
        const recipes = ctx.request.body?.recipes
        if (isPlacements(recipes)) {
            respondToListChange(ctx, await recipeService.moveRecipes({
                principal: principal(ctx),
                folderId: ctx.params.id === NO_FOLDER_ID ? null : ctx.params.id,
                recipes
            }), recipesAnswer)
        } else {
            ctx.status = 400
            ctx.body = {code: 'MOVE_INVALID'}
        }
    })
    .post('/folder', requireAuth, async ctx => {
        const {id, name, parentId, defaultAssetFolder, defaultWorkspaceFolder} = ctx.request.body || {}
        const folderName = validFolderName(name)
        if (id === NO_FOLDER_ID) {
            ctx.status = 400
            ctx.body = {code: 'FOLDER_ID_RESERVED'}
        } else if (folderName === null) {
            ctx.status = 400
            ctx.body = {code: 'FOLDER_NAME_INVALID'}
        } else {
            respondToListChange(ctx, await recipeService.createFolder({
                principal: principal(ctx),
                folder: {id, name: folderName, parentId: parentId || null, defaultAssetFolder, defaultWorkspaceFolder}
            }), foldersAnswer)
        }
    })
    .post('/restore', requireAuth, async ctx => {
        const restore = parseRestore(ctx.request.body)
        if (restore) {
            respondToListChange(
                ctx, await recipeService.restoreItems({principal: principal(ctx), ...restore}), listsAnswer
            )
        } else {
            ctx.status = 400
            ctx.body = {code: 'RESTORE_INVALID'}
        }
    })
    .get('/folder', requireAuth, async ctx => {
        ctx.body = await recipeService.listFolders({principal: principal(ctx)})
    })
    .post('/:id', requireAuth, async ctx => {
        const expected = parseExpectedRevision(ctx.query.expectedRevision)
        if (expected.invalid) {
            ctx.status = 400
            ctx.body = {code: 'INVALID_EXPECTED_REVISION'}
        } else {
            const {folderId, type, name} = ctx.query
            respondToSave(ctx, await recipeService.saveRecipe({
                principal: principal(ctx),
                recipe: {
                    id: ctx.params.id,
                    // Query strings cannot carry null; an empty folder therefore maps to SQL NULL.
                    folderId: folderId || null,
                    name,
                    type,
                    content: await gzippedJsonBody(ctx)
                },
                expectedRevision: expected.revision
            }))
        }
    })
    .delete('/:id', requireAuth, async ctx => {
        respondToListChange(ctx, await recipeService.removeRecipes({
            principal: principal(ctx), recipeIds: [ctx.params.id]
        }), recipesAnswer)
    })
    .get('/:id', requireAuth, async ctx => {
        const recipe = await recipeService.loadRecipe({
            principal: principal(ctx), recipeId: ctx.params.id
        })
        if (recipe) {
            noStore(ctx)
            ctx.body = recipe
        } else {
            ctx.status = 404
        }
    })
    .get('/', requireAuth, async ctx => {
        noStore(ctx)
        ctx.body = await recipeService.listRecipes({principal: principal(ctx)})
    })
    .delete('/', requireAuth, async ctx => {
        const removal = parseRemoval(ctx.request.body)
        if (removal) {
            respondToListChange(
                ctx, await recipeService.removeItems({principal: principal(ctx), ...removal}), listsRemovalAnswer
            )
        } else {
            ctx.status = 400
            ctx.body = {code: 'REMOVE_INVALID'}
        }
    })

const respondToSave = (ctx, result) => {
    if (result.outcome === 'saved') {
        ctx.body = {revision: result.revision}
    } else if (result.outcome === 'conflict') {
        ctx.status = 412
        ctx.body = {code: 'RECIPE_REVISION_CONFLICT', currentRevision: result.currentRevision}
    } else if (result.outcome === 'typeMismatch') {
        ctx.status = 409
        ctx.body = {code: 'RECIPE_TYPE_MISMATCH'}
    } else if (result.outcome === 'notFound') {
        ctx.status = 404
    } else {
        throw new Error(`Unrecognized save outcome: ${result.outcome}`)
    }
}

const respondToListChange = (ctx, result, answer) => {
    const refusal = LIST_REFUSALS[result.outcome]
    if (LIST_SUCCESSES.has(result.outcome)) {
        ctx.body = answer(result)
    } else if (refusal) {
        ctx.status = refusal.status
        ctx.body = {code: refusal.code, ...refusal.extra?.(result)}
    } else {
        throw new Error(`Unrecognized list change outcome: ${result.outcome}`)
    }
}

const LIST_SUCCESSES = new Set(['created', 'updated', 'saved', 'removed', 'moved', 'restored'])
const listsAnswer = ({folders, recipes}) => ({folders, recipes})
// A removal names the recipes it took, which an undo restores: one another tab removed first is not among them.
const listsRemovalAnswer = ({folders, recipes, removedIds}) => ({folders, recipes, removedIds})

const LIST_REFUSALS = {
    folderNotFound: {status: 409, code: 'FOLDER_NOT_FOUND'},
    placementChanged: {status: 409, code: 'RECIPE_PLACEMENT_CHANGED', extra: ({recipeIds}) => ({recipeIds})},
    changed: {status: 409, code: 'FOLDER_CHANGED', extra: ({current}) => ({current})},
    notFound: {status: 404, code: 'FOLDER_NOT_FOUND'},
    exists: {status: 409, code: 'FOLDER_EXISTS'},
    parentNotFound: {status: 409, code: 'FOLDER_PARENT_NOT_FOUND'},
    nameTaken: {status: 409, code: 'FOLDER_NAME_TAKEN'},
    cycle: {status: 409, code: 'FOLDER_CYCLE'}
}

const recipesAnswer = ({recipes}) => recipes
const foldersAnswer = ({folders}) => folders

const principal = ctx => ctx.state.currentUser

const isIds = body => Array.isArray(body) && body.every(id => typeof id === 'string')

const isPlacements = body => Array.isArray(body) && body.every(recipe =>
    typeof recipe?.id === 'string' && isFolderId(recipe.folderId))

// The root travels as null, or as the strings '' and 'none'.
const isFolderId = value => value === null || typeof value === 'string'

const isFolderSeen = folder =>
    typeof folder?.id === 'string' && typeof folder.name === 'string' && isFolderId(folder.parentId)

// Null unless the body is an object holding both lists, the folders as the tab saw them and the recipes all as ids
// or all as placements.
const parseRemoval = body => {
    const {folders, recipes} = isObject(body) ? body : {}
    return Array.isArray(folders) && folders.every(isFolderSeen) && (isIds(recipes) || isPlacements(recipes))
        ? {folders, recipes}
        : null
}

const parseRestore = body => {
    const {folders, recipes} = isObject(body) ? body : {}
    return isIds(folders) && isIds(recipes) ? {folderIds: folders, recipeIds: recipes} : null
}

const isObject = body => body !== null && typeof body === 'object' && !Array.isArray(body)

const isChange = field => field !== null && typeof field === 'object' && 'from' in field && 'to' in field

const isNameChange = field => isChange(field) && typeof field.from === 'string'

const isParentChange = field => isChange(field) && isFolderId(field.from) && isFolderId(field.to)

// Null unless the update is well formed; a null name means the new name is invalid. `from` values travel as
// sent because the repository compares them exactly.
const parseFolderUpdate = body => {
    const {name, parentId} = body || {}
    if (!isWellFormedUpdate(name, parentId)) {
        return null
    } else {
        const newName = name === undefined ? undefined : validFolderName(name.to)
        return newName === null
            ? {name: null}
            : {
                name: name === undefined ? undefined : {from: name.from, to: newName},
                parentId: parentId === undefined ? undefined : {from: parentId.from, to: parentId.to}
            }
    }
}

// At least one field, and each one given a {from, to} pair of the right types. A malformed field is refused
// rather than dropped: dropping it would apply the rest of the update alone.
const isWellFormedUpdate = (name, parentId) =>
    (name !== undefined || parentId !== undefined)
    && (name === undefined || isNameChange(name))
    && (parentId === undefined || isParentChange(parentId))

// Trimmed, so " Kenya" and "Kenya" cannot sit side by side. The GUI's shorter limit is not applied: folders made
// from projects can be longer than it. A "/" would read as a path separator; stored names are not checked.
const validFolderName = name => {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    return trimmed.length > 0 && !trimmed.includes('/') && [...trimmed].length <= MAX_FOLDER_NAME_CHARACTERS
        ? trimmed
        : null
}

// Absence means create, so a malformed value must be rejected here rather than reaching the service as
// an absent precondition.
const parseExpectedRevision = value => {
    if (value === undefined) {
        return {}
    } else {
        const revision = Number(value)
        return Number.isSafeInteger(revision) && revision > 0 ? {revision} : {invalid: true}
    }
}

// Read the raw request stream (the GUI posts application/octet-stream, which koa-bodyparser leaves
// untouched) and gunzip it to the recipe document.
const gzippedJsonBody = async ctx => {
    const compressed = await rawBody(ctx.req, MAX_RECIPE_BYTES)
    const json = await gunzip$(compressed, {maxOutputLength: MAX_RECIPE_BYTES}).catch(error => {
        throw error.code === 'ERR_BUFFER_TOO_LARGE' ? recipeTooLarge() : error
    })
    return JSON.parse(json.toString('utf8'))
}

// Past the limit the remaining upload is left to drain unread, so the 413 still reaches the client.
const rawBody = (req, limit) => new Promise((resolve, reject) => {
    const chunks = []
    let length = 0
    const onData = chunk => {
        length += chunk.length
        if (length > limit) {
            req.off('data', onData)
            reject(recipeTooLarge())
        } else {
            chunks.push(chunk)
        }
    }
    req.on('data', onData)
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
})

const recipeTooLarge = () =>
    new ClientException(`Recipe exceeds ${MAX_RECIPE_BYTES} bytes`, {statusCode: 413, errorCode: 'RECIPE_TOO_LARGE'})

const noStore = ctx => ctx.set('Cache-Control', 'no-store')

export {createRoutes}
