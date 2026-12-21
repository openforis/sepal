import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import createSliceType from '~/app/home/body/process/recipe/ccdcSlice/ccdcSlice'
import * as toolbarModule from '~/app/home/body/process/recipe/ccdcSlice/panels/ccdcSliceToolbar'
import {outputBandsOf} from '~/app/home/body/process/recipe/ccdcSlice/sliceEvidence'
import * as aoiModule from '~/app/home/body/process/recipe/map/aoi'
import * as layerSourceModule from '~/app/home/body/process/recipe/map/recipeImageLayerSource'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as mapModule from '~/app/home/map/map'
import {select} from '~/store'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

const assetMetadata$ = vi.fn()
// The token Earth Engine reports for every asset: the update time the asset store lists for it.
const versions = {current: '1'}

stubPanelApi(() => ({
    gee: {
        assetMetadata$: (...args) => assetMetadata$(...args),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: versions.current}))})
    }
}))
stubMessages(key => key)
// The map and what it carries are not under test: the slice's own mount of its evidence sync is.
stubPanelFunctions(mapModule, {Map: ({children}) => children})
stubPanelFunctions(aoiModule, {Aoi: () => null})
stubPanelFunctions(layerSourceModule, {initializeLayers: () => {}})
stubPanelFunctions(toolbarModule, {CcdcSliceToolbar: () => null})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root
const sliceType = createSliceType()
registerPanelRecipeTypes(() => [sliceType])

beforeEach(() => {
    assetMetadata$.mockReset()
    versions.current = '1'
})

afterEach(disposeInstalledSessions)

afterEach(() => {
    if (root) {
        act(() => root.unmount())
        root = null
    }
})

describe('opening a saved Slice', () => {
    it('preserves the selected preset when its source is read', () => {
        const saved = aSavedSlice()
        assetMetadata$.mockReturnValue(of(segmentMetadata()))

        openSlice(saved)

        const presets = sliceType.getPreSetVisualizations(currentRecipe())
        expect(presets).toContainEqual(expect.objectContaining(selectedStyle(saved)))
    })

    it('restores the selected preset after the initial read fails and the same source recovers', () => {
        const saved = aSavedSlice()
        assetMetadata$.mockReturnValue(throwError(() => new Error('unreachable')))
        openSlice(saved)
        expect(outputBandsOf(currentRecipe())).toEqual([])
        assetMetadata$.mockReturnValue(of(segmentMetadata()))

        versions.current = '2'
        act(() => actionBuilder('ASSET_UPDATED')
            .set('assets.user', [{id: ORIGINAL_ASSET.id, updateTime: '2'}])
            .dispatch())

        const presets = sliceType.getPreSetVisualizations(currentRecipe())
        expect(presets).toContainEqual(expect.objectContaining(selectedStyle(saved)))
    })

    it('does not transfer the selected preset to a replacement while the initial read is pending', () => {
        const saved = aSavedSlice()
        const pending = new Subject()
        assetMetadata$.mockReturnValueOnce(pending).mockReturnValue(of(segmentMetadata('3')))
        openSlice(saved)

        act(() => actionBuilder('CHANGE_SOURCE')
            .set(['process.loadedRecipes', saved.id, 'model.source'], REPLACEMENT_ASSET)
            .dispatch())
        act(() => {
            pending.next(segmentMetadata())
            pending.complete()
        })

        const recipe = currentRecipe()
        const presets = sliceType.getPreSetVisualizations(recipe)
        expect(presets).toContainEqual(expect.objectContaining({bands: ['ndvi'], max: [3]}))
        expect(presets.map(({id}) => id)).not.toContain(selectedStyle(saved).id)
        expect(selectedStyle(recipe)).toEqual(selectedStyle(saved))
    })

    it('does not transfer the selected preset to a replacement after the initial read fails', () => {
        const saved = aSavedSlice()
        assetMetadata$.mockReturnValue(throwError(() => new Error('unreachable')))
        openSlice(saved)
        expect(outputBandsOf(currentRecipe())).toEqual([])
        assetMetadata$.mockReturnValue(of(segmentMetadata('3')))

        act(() => actionBuilder('CHANGE_SOURCE')
            .set(['process.loadedRecipes', saved.id, 'model.source'], REPLACEMENT_ASSET)
            .dispatch())

        const recipe = currentRecipe()
        const presets = sliceType.getPreSetVisualizations(recipe)
        expect(presets).toContainEqual(expect.objectContaining({bands: ['ndvi'], max: [3]}))
        expect(presets.map(({id}) => id)).not.toContain(selectedStyle(saved).id)
        expect(selectedStyle(recipe)).toEqual(selectedStyle(saved))
    })
})

const openSlice = recipe => {
    const initialState = {
        process: {
            loadedRecipes: {[recipe.id]: recipe},
            tabs: [{id: recipe.id}],
            recipes: []
        },
        assets: {user: [{id: ORIGINAL_ASSET.id, updateTime: '1'}]},
        user: {currentUser: {}}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    const Slice = sliceType.components.recipe
    root = createRoot(document.createElement('div'))
    act(() => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <Recipe id={recipe.id}>
                    <Slice/>
                </Recipe>
            </SourceRuntimeProvider>
        </Provider>
    ))
}

const currentRecipe = () => select(['process.loadedRecipes', 'slice'])

const selectedStyle = recipe => recipe.layers.areas.center.imageLayer.layerConfig.visParams

const aSavedSlice = ({source = ORIGINAL_ASSET} = {}) => ({
    id: 'slice',
    type: 'CCDC_SLICE',
    model: {
        source,
        date: {dateType: 'SINGLE', date: '2020-06-01'},
        options: {gapStrategy: 'INTERPOLATE', harmonics: 3}
    },
    ui: {initialized: true},
    layers: {
        areas: {
            center: {
                imageLayer: {
                    sourceId: 'this-recipe',
                    layerConfig: {
                        visParams: {id: 'saved-preset', type: 'continuous', bands: ['ndvi'], min: [0], max: [2]}
                    }
                }
            }
        }
    }
})

const segmentMetadata = (max = '2') => ({
    bandNames: ['ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude'],
    properties: {
        visualization_0_bands: 'ndvi',
        visualization_0_type: 'continuous',
        visualization_0_min: '0',
        visualization_0_max: max
    }
})

const ORIGINAL_ASSET = {type: 'ASSET', id: 'users/test/original', dateFormat: 2}
const REPLACEMENT_ASSET = {type: 'ASSET', id: 'users/test/replacement', dateFormat: 2}
