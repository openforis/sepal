import _ from 'lodash'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import bandMath from '~/app/home/body/process/recipe/bandMath/bandMath'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {recipeRendererFor} from '~/app/home/body/process/recipeImageLayers'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {published$} from '~/widget/notificationPublisher'
import {registerPanelRecipeTypes, stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

// An additional image layer that shows another recipe. Two things are asked of it: that it loads what it
// names, and that it does not copy what that recipe owns. Resolved as the map resolves it (imageLayerSources.jsx), over a
// real store and recipe session; the recipe module answers each read when a case says so.
//
// Derived from a saved Masking recipe that carried `{"type": "Recipe", "sourceConfig": {}}` - an entry
// applied while nothing was selected, which named no recipe at all and asked for one on every open.

const HOST = 'host-1'
const io = {storage: null}
stubPanelApi(() => ({
    recipe: {
        load$: id => io.storage.load$(id),
        save$: request => io.storage.save$(request),
        loadAll$: () => of([])
    }
}))
useEnglishCatalog()
registerPanelRecipeTypes(() => [bandMath()])
const resolveSource = createImageLayerSourceResolver(recipeRendererFor)

let root, container, store, notifications, unsubscribe, logged

beforeEach(() => {
    notifications = []
    unsubscribe = published$.subscribe(notification => notifications.push(notification))
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    unsubscribe.unsubscribe()
    logged.mockRestore()
    disposeInstalledSessions()
})

// The entry names nothing. Asking for it produced `/api/processing-recipes/undefined`, and because the
// answer never arrived the next render asked again.
describe('a saved layer entry that names no recipe', () => {
    const incomplete = {id: 'layer-1', type: 'Recipe', sourceConfig: {}}

    it('is not requested when the recipe is opened, nor again on every render, and reports nothing', async () => {
        await show(incomplete)

        await show(incomplete)
        await show({...incomplete})

        expect(io.storage.reads()).toEqual([])
        expect(notifications).toEqual([])
    })
})

describe('a layer entry naming a recipe', () => {
    const valid = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'source-1'}}
    const added = {id: 'layer-1', type: 'Recipe', sourceConfig: {recipeId: 'source-1'}}

    it('is loaded', async () => {
        await show(valid)

        expect(io.storage.reads()).toEqual(['source-1'])
    })

    it('records the loaded recipe\'s name on a source the layout added', async () => {
        await show(added, {layers: {additionalImageLayerSources: [added]}})

        await answer('source-1', SOURCE)

        expect(selectFrom(store.getState(), ['process.loadedRecipes', HOST, 'layers.additionalImageLayerSources', {id: 'layer-1'}, 'sourceConfig.description'])).toBe('Band math')
    })

    // Derived from the recipe's inputs and named from the listing: a write here would save an entry for it.
    it('writes nothing for a source derived from the recipe\'s inputs', async () => {
        await show(valid)

        await answer('source-1', SOURCE)

        expect(hostRecipe().layers).toBeUndefined()
    })

    // The styles belong to the recipe being shown, and are read from it wherever they are offered. Copying
    // them here left the consumer holding a snapshot that an edit or a deletion there could never correct.
    it('copies none of that recipe\'s styles into this one', async () => {
        await show(added, {layers: {additionalImageLayerSources: [added]}})

        await answer('source-1', {...SOURCE, layers: {userDefinedVisualizations: {'this-recipe': [{id: 'v-ratio', bands: ['ratio']}]}}})

        expect(hostRecipe().layers.userDefinedVisualizations).toBeUndefined()
    })
})

// Derived from a saved Masking recipe whose layer source 'optical_2' names a recipe that no longer loads. The
// notification showed the transport error serialized as JSON. A recipe found gone is now marked on the source, for
// Layers to show (missingLayerSources.js), rather than notified each time the recipe opens.
describe('a layer entry whose recipe cannot be loaded', () => {
    const optical2 = {
        id: 'f4c19176-aade-4f1f-bc4f-68d95ce2eaa9',
        type: 'Recipe',
        sourceConfig: {recipeId: 'f4c19176-aade-4f1f-bc4f-68d95ce2eaa9', description: 'optical_2'}
    }
    const entry = {...optical2, id: 'layer-optical-2'}

    it('marks a recipe that is gone on the source naming it, rather than notifying it, and keeps the source as saved', async () => {
        await show(entry, {layers: {additionalImageLayerSources: [entry]}})

        await fail(entry.sourceConfig.recipeId)

        expect(notifications).toEqual([])
        expect(markOf(entry.id)).toEqual({recipeId: entry.sourceConfig.recipeId})
        expect(hostRecipe().layers).toEqual({additionalImageLayerSources: [entry]})
    })

    it('reports any other failure by the source naming it, and the error as the user is told errors', async () => {
        const failure = ajaxError(500)
        await show(optical2)

        await fail(optical2.sourceConfig.recipeId, failure)

        expect(notifications).toHaveLength(1)
        const [{message, error}] = notifications
        expect(message).toContain('optical_2')
        expect(error).toBe(msg('notifications.error.generic'))
        expect(Object.values(notifications[0]).filter(value => typeof value === 'string').join(' ')).not.toMatch(
            /ajax error|processing-recipes|private backend detail|\{"/
        )
        expect(markOf(optical2.id)).toBeUndefined()
    })

    it('logs what it does not show', async () => {
        const failure = ajaxError(404)
        await show(optical2)

        await fail(optical2.sourceConfig.recipeId, failure)

        expect(logged.mock.calls.flat()).toContain(failure)
    })
})

// A source edited to name another recipe while the first is still being read, as Layers edits a source in place.
describe('a layer entry naming another recipe since', () => {
    const before = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'gone'}}
    const after = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'other'}}

    it('marks nothing on a late answer that the recipe it named first is gone', async () => {
        await show(before)
        await show(after)

        await fail('gone')

        expect(markOf('source-1')).toBeUndefined()
        expect(notifications).toEqual([])
    })

    it('clears the mark of the recipe it named before, and reads the one it names now', async () => {
        await show(before)
        await fail('gone')
        expect(markOf('source-1')).toEqual({recipeId: 'gone'})

        await show(after)

        expect(markOf('source-1')).toBeUndefined()
        expect(io.storage.pendingReads()).toEqual(['other'])
    })
})

describe('a layer entry naming again the recipe it was found missing for', () => {
    const missing = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'gone'}}
    const other = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'other'}}

    it('reads it again, marking it again', async () => {
        await show(missing)
        await fail('gone')
        await show(other)
        await answer('other', {...SOURCE, id: 'other', title: 'Other'})

        await show(missing)
        await fail('gone')

        expect(io.storage.reads()).toEqual(['gone', 'other', 'gone'])
        expect(markOf('source-1')).toEqual({recipeId: 'gone'})
    })
})

const SOURCE = {id: 'source-1', type: 'BAND_MATH', title: 'Band math', model: {}}

const hostRecipe = () => store.getState().process.loadedRecipes[HOST]

const markOf = sourceId => selectFrom(hostRecipe(), ['ui.missingImageLayerSources', sourceId])

// As an rxjs AjaxError carries it: the request, the status and the response body.
const ajaxError = status => ({
    name: 'AjaxError',
    message: `ajax error ${status}`,
    status,
    request: {method: 'GET', url: '/api/processing-recipes/f4c19176-aade-4f1f-bc4f-68d95ce2eaa9'},
    response: {error: 'private backend detail', path: '/api/processing-recipes/f4c19176-aade-4f1f-bc4f-68d95ce2eaa9'}
})

async function answer(id, record) {
    await act(async () => io.storage.answer(id, record))
}

// A read the recipe module refuses: not found, unless the case says how.
async function fail(id, error) {
    await act(async () => io.storage.fail(id, error))
}

// The source's component as the map resolves it, mounted in a recipe that lists it; showing another source in its place
// renders it again with that, as Layers' edit does.
async function show(source, hostFields = {}) {
    if (!root) {
        io.storage = recipeStorage({answerReads: false})
        const opening = storedOpenRecipes({
            user: {currentUser: {googleTokens: {accessToken: 'token'}}},
            process: {
                loadedRecipes: {[HOST]: {id: HOST, type: 'BAND_MATH', revision: 1, ui: {initialized: true}, model: {}, ..._.cloneDeep(hostFields)}},
                recipes: [{id: HOST, name: 'Host', type: 'BAND_MATH', revision: 1}],
                recipeListing: {checkedAt: Date.now()},
                saveStates: {},
                projects: [],
                tabs: [{id: HOST}]
            }
        }, io.storage)
        store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
        installStore(store)
        opening.openIn(store)
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    }
    await act(async () => root.render(
        <Provider store={store}>
            <Recipe id={HOST}>
                {resolveSource({recipe: hostRecipe(), source, layerConfig: {}}).sourceComponent}
            </Recipe>
        </Provider>
    ))
    await act(async () => {})
}
