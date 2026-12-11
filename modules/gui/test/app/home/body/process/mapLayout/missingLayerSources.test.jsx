import {act, useContext} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import {MapLayerSourceContext} from '~/app/home/body/process/mapLayerSourceContext'
import {ImageLayerSources, removeImageLayerSource} from '~/app/home/body/process/mapLayout/imageLayerSources'
import {MapLayout, MapLayoutButton} from '~/app/home/body/process/mapLayout/mapLayout'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import errorIndicatorStyles from '~/widget/errorIndicator.module.css'
import {EventShield} from '~/widget/eventShield'
import listItemStyles from '~/widget/listItem.module.css'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {Toolbar} from '~/widget/toolbar/toolbar'
import toolbarButtonStyles from '~/widget/toolbar/toolbarButton.module.css'
import * as tooltip from '~/widget/tooltip'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// A recipe's saved image layer sources, none shown by any map area, as the map mounts what reads each and Layers lists
// them, over a real store: a source naming a recipe that no longer exists marks the Layers button and its own row,
// naming the recipe, without a notification, until it is removed or names a recipe that loads. The server answers at
// once.

const io = {storage: null}
stubPanelApi(() => ({
    recipe: {
        save$: request => io.storage.save$(request),
        loadAll$: () => NEVER,
        load$: id => id === DELETED
            ? throwError(() => ({name: 'AjaxError', status: 404}))
            : id === PENDING ? NEVER : of({id, type: 'MOSAIC', title: `Recipe ${id}`, model: {}})
    }
}))
stubMessages((key, values) => values ? `${key} ${JSON.stringify(values)}` : key)
const notified = []
stubPanelFunctions(Notifications, {error: notification => notified.push(notification)})
// A tooltip's text is rendered where it is attached, to be read without hovering.
stubPanelFunctions(tooltip, {
    Tooltip: ({msg, disabled, children}) => msg && !disabled && typeof msg !== 'function'
        ? <span data-tooltip={JSON.stringify([msg].flat().filter(line => typeof line === 'string'))}>{children}</span>
        : children
})

const DELETED = 'deleted-recipe'
const PENDING = 'pending-recipe'

const resolveSource = createImageLayerSourceResolver(() => undefined)

const ID = 'host-1'

let root, container, store

beforeEach(() => {
    notified.length = 0
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('a saved layer source naming a recipe that no longer exists, shown by no map area', () => {
    it('marks Layers and its own row, naming the recipe, without a notification', async () => {
        await open()

        expect(notified).toEqual([])
        expect(layersMarked()).toBe(true)
        expect(rowsMarked()).toEqual(['Old mosaic'])
        expect(rowTooltip('Old mosaic')).toContain('imageLayerSources.Recipe.notFound')
        expect(rowTooltip('Old mosaic')).toContain('Old mosaic')
    })

    it('marks nothing once it is removed', async () => {
        await open()

        await act(async () => removeImageLayerSource({sourceId: 'missing-source', recipeId: ID}))

        expect(layersMarked()).toBe(false)
        expect(rowsMarked()).toEqual([])
    })

    it('marks nothing once it names another recipe, while that recipe is read', async () => {
        await open()

        await replaceRecipe(PENDING)

        expect(layersMarked()).toBe(false)
        expect(rowsMarked()).toEqual([])
    })

    it('marks nothing once it names a recipe that loads', async () => {
        await open()

        await replaceRecipe('recipe-3')

        expect(layersMarked()).toBe(false)
        expect(rowsMarked()).toEqual([])
        expect(model().layers.additionalImageLayerSources.map(({id}) => id))
            .toEqual(['missing-source', 'healthy-source', 'asset-source'])
    })
})

const SOURCES = [
    {id: 'missing-source', type: 'Recipe', sourceConfig: {recipeId: DELETED, description: 'Old mosaic'}},
    {id: 'healthy-source', type: 'Recipe', sourceConfig: {recipeId: 'recipe-2', description: 'Recipe recipe-2'}},
    {id: 'asset-source', type: 'Asset', sourceConfig: {asset: 'users/x/image', label: 'image'}}
]

// What reads each image layer source, mounted for every source whether or not an area shows it, as the map mounts it.
const SourceReaders = withRecipe(recipe => ({recipe, sources: selectFrom(recipe, 'layers.additionalImageLayerSources') || []}))(
    ({recipe, sources}) => {
        const resolveSource = useContext(MapLayerSourceContext)
        return <>{sources.map(source => resolveSource({recipe, source}).sourceComponent).filter(Boolean)}</>
    }
)

async function open() {
    const initialState = {
        dimensions: {width: 1280, height: 800},
        process: {
            loadedRecipes: {[ID]: {
                id: ID, type: 'MOSAIC', revision: 1, ui: {initialized: true}, model: {},
                layers: {
                    areas: {center: {id: 'default-layer', imageLayer: {sourceId: 'google'}, featureLayers: []}},
                    mode: 'grid',
                    additionalImageLayerSources: SOURCES
                }
            }},
            recipes: [{id: ID, name: 'Host', type: 'MOSAIC', revision: 1}],
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            tabs: [{id: ID}]
        }
    }
    io.storage = recipeStorage()
    const opening = storedOpenRecipes(initialState, io.storage)
    store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    opening.openIn(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <MapLayerSourceContext.Provider value={resolveSource}>
            <Provider store={store}>
                <ActivationContext id='root'>
                    <Recipe id={ID}>
                        <EventShield>
                            <PortalContainer/>
                            <PortalContainer id='panels'/>
                            <PortalContext id='panels'>
                                <SourceReaders/>
                                <MapLayout/>
                                <Toolbar vertical placement='top-right'>
                                    <MapLayoutButton/>
                                </Toolbar>
                                <ImageLayerSources/>
                            </PortalContext>
                        </EventShield>
                    </Recipe>
                </ActivationContext>
            </Provider>
        </MapLayerSourceContext.Provider>
    ))
    await settled()
}

// The source made to name another recipe, as Layers edits it in place.
async function replaceRecipe(recipeId) {
    await act(async () => actionBuilder('REPLACE_SOURCE_RECIPE')
        .set(['process.loadedRecipes', ID, 'layers.additionalImageLayerSources', {id: 'missing-source'}, 'sourceConfig.recipeId'], recipeId)
        .dispatch())
    await settled()
}

async function settled() {
    for (let i = 0; i < 5; i++) {
        await act(async () => {})
    }
}

const model = () => selectFrom(store.getState(), ['process.loadedRecipes', ID])

const layersButton = () => document.querySelector('svg[data-icon="layer-group"]').closest('button')

const layersMarked = () => layersButton().classList.contains(toolbarButtonStyles.error)

// The sources whose rows are marked in error, by the description each shows.
const rowsMarked = () => [...document.getElementsByClassName(errorIndicatorStyles.indicator)]
    .map(indicator => indicator.closest(`.${listItemStyles.verticalWrapper}`))
    .map(row => SOURCES.map(({sourceConfig: {description, label}}) => description || label).find(name => row.textContent.includes(name)))

const rowTooltip = name => [...document.querySelectorAll('[data-tooltip]')]
    .filter(element => element.closest(`.${listItemStyles.verticalWrapper}`)?.textContent.includes(name))
    .flatMap(element => JSON.parse(element.dataset.tooltip))
    .join(' | ')
