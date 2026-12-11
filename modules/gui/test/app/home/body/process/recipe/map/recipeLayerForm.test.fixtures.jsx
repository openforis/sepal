import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider, useSelector} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {Subject} from 'rxjs'
import {afterEach, beforeEach} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {sourceStatus} from '~/app/home/body/process/recipe/outputs/sourceStatus'
import {Recipe} from '~/app/home/body/process/recipeContext'
import * as selectorModule from '~/app/home/map/imageLayerSource/visualizationSelector'
import {LayerSourceStatus} from '~/app/home/map/layerSourceStatus'
import {MapAreaContext} from '~/app/home/map/mapAreaContext'
import * as mapAreaLayout from '~/app/home/map/mapAreaLayout'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {SplitContext} from '~/widget/split/splitContext'
import {TabContext} from '~/widget/tabs/tabContext'
import {stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'

// A recipe type's image layer form as its layer renders it (recipeImageLayer.jsx): the renderer the registry names, given
// the recipe, its layer config and the read of its output, in the center area of a real store and recipe session. As the
// map does, the area merges each write the form makes into the layer config. Only the map's placement of the layer is
// left out: the layer handed to the area is recorded, and the selector's props are kept as the form gave them.

const LAYER_CONFIG = 'layers.areas.center.imageLayer.layerConfig'

export const stubLayerFormShell = () => {
    const shell = {handed: [], selector: null}
    const Selector = selectorModule.VisualizationSelector
    stubPanelFunctions(mapAreaLayout, {MapAreaLayout: ({form, layer}) => {
        shell.handed.push(layer)
        return form
    }})
    stubPanelFunctions(selectorModule, {VisualizationSelector: props => {
        shell.selector = props
        return <Selector {...props}/>
    }})
    beforeEach(() => {
        shell.handed = []
        shell.selector = null
    })
    return shell
}

export const layerFormMount = () => {
    const mounted = {root: null, container: null}
    afterEach(async () => {
        await act(async () => mounted.root?.unmount())
        mounted.root = null
        mounted.container?.remove()
        disposeInstalledSessions()
    })
    return async ({Form, recipe, layerConfig, read, layerFor = () => null, host = null}) => {
        const id = recipe.id
        const hostId = host ? host.id : id
        const loaded = [recipe, ...(host ? [host] : [])]
        const writes = []
        const storage = recipeStorage()
        const opening = storedOpenRecipes({
            user: {currentUser: {googleTokens: {accessToken: 'token'}}},
            process: {
                loadedRecipes: Object.fromEntries(loaded.map(each => [each.id, {revision: 1, ...each}])),
                recipes: loaded.map(each => ({id: each.id, name: each.id, type: each.type, revision: 1})),
                recipeListing: {checkedAt: Date.now()},
                saveStates: {},
                projects: [],
                tabs: loaded.map(each => ({id: each.id}))
            },
            assets: {user: [], other: []},
            dimensions: {width: 1024, height: 768}
        }, storage)
        const store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
        installStore(store)
        opening.openIn(store)
        const dispatchConfig = changes => actionBuilder('UPDATE_LAYER_CONFIG')
            .assign(['process.loadedRecipes', hostId, LAYER_CONFIG], changes)
            .dispatch()
        if (layerConfig) {
            actionBuilder('SELECT_VISUALIZATION').set(['process.loadedRecipes', hostId, LAYER_CONFIG], layerConfig).dispatch()
        }
        const mapArea = {
            area: 'center',
            updateLayerConfig: changes => {
                writes.push(changes)
                dispatchConfig(changes)
            },
            includeAreaFeatureLayerSource: () => {},
            excludeAreaFeatureLayerSource: () => {}
        }
        const Host = () => {
            const shown = useSelector(state => state.process.loadedRecipes[id])
            const current = useSelector(state => state.process.loadedRecipes[hostId])
            const config = selectFrom(current, LAYER_CONFIG)
            const imageOutput = read(shown, config)
            return (
                <MapAreaContext mapArea={mapArea}>
                    <LayerSourceStatus status={{...sourceStatus({output: imageOutput}), describing: false, heldSource: null, refresh: () => {}, refreshing: false}}>
                        <Form
                            currentRecipe={current}
                            recipe={shown}
                            source={{id: host ? 'layer-source-1' : 'this-recipe'}}
                            layer={layerFor(shown, config)}
                            layerConfig={config}
                            imageOutput={imageOutput}
                            map={{}}/>
                    </LayerSourceStatus>
                </MapAreaContext>
            )
        }
        const render = () => act(async () => mounted.root.render(
            <Provider store={store}>
                <ActivationContext id='root'>
                    <Recipe id={hostId}>
                        <TabContext id={hostId} busyIn$={new Subject()}>
                            <EventShield>
                                <PortalContainer/>
                                <PortalContainer id='panels'/>
                                <PortalContext id='panels'>
                                    <SplitContext.Provider value={{container: mounted.container, mode: 'grid', maximize: null}}>
                                        <Host/>
                                    </SplitContext.Provider>
                                </PortalContext>
                            </EventShield>
                        </TabContext>
                    </Recipe>
                </ActivationContext>
            </Provider>
        ))
        mounted.container = document.createElement('div')
        document.body.appendChild(mounted.container)
        mounted.root = createRoot(mounted.container)
        await render()
        await settled()
        return {
            writes,
            container: mounted.container,
            recipe: () => store.getState().process.loadedRecipes[id],
            layerConfig: () => selectFrom(store.getState(), ['process.loadedRecipes', hostId, LAYER_CONFIG]),
            edit: async edited => {
                await act(async () => actionBuilder('EDIT_RECIPE')
                    .assign(['process.loadedRecipes', id], {model: edited.model, ui: edited.ui})
                    .dispatch())
                await settled()
            },
            rerender: async () => {
                await render()
                await settled()
            },
            choose: async label => {
                const button = [...mounted.container.querySelectorAll('button')].find(({textContent}) => textContent === label)
                await act(async () => button.click())
                await settled()
            }
        }
    }
}

export async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
