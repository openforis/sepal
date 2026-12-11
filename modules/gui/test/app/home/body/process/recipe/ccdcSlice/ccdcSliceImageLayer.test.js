import {act, createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER} from 'rxjs'
import {afterEach, expect, it} from 'vitest'

import {CCDCSliceImageLayer} from '~/app/home/body/process/recipe/ccdcSlice/ccdcSliceImageLayer'
import {outputBandsOf} from '~/app/home/body/process/recipe/ccdcSlice/sliceEvidence'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {LayerSourceStatus} from '~/app/home/map/layerSourceStatus'
import {MapAreaContext} from '~/app/home/map/mapAreaContext'
import * as layout from '~/app/home/map/mapAreaLayout'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

const NDVI = {id: 't-ndvi', bands: ['ndvi'], type: 'continuous', palette: ['#000', '#fff']}
const ANOTHER_NDVI = {id: 't-ndvi-2', bands: ['ndvi'], type: 'continuous', palette: ['#111', '#222']}
const UNPRODUCED = {id: 't-nbr', bands: ['nbr'], type: 'continuous'}

const BREAK_DATE = 'tBreak'

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
stubPanelFunctions(layout, {MapAreaLayout: ({form}) => form})

let root, container

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

it('offers styles for bands the slice produces and excludes a template for an unsupported band', async () => {
    await mountSelector(sliceShowing([NDVI, UNPRODUCED]))
    await showOptions()

    expect(options().map(option => option.textContent)).toEqual(['ndvi', BREAK_DATE])
})

it('applies each preset independently when both styles use the same band', async () => {
    const selected = await mountSelector(sliceShowing([NDVI, ANOTHER_NDVI]))

    await showOptions()
    await act(async () => options()[0].click())
    await showOptions()
    await act(async () => options()[1].click())

    expect(selected).toEqual([expect.objectContaining(NDVI), expect.objectContaining(ANOTHER_NDVI)])
})

it('labels the presets with the bands they describe', async () => {
    await mountSelector(sliceShowing([NDVI, ANOTHER_NDVI]))
    await showOptions()

    expect(options().map(option => option.textContent)).toEqual(['ndvi', 'ndvi', BREAK_DATE])
})

it('does not offer the break-date preset when the slice produces no break dates', async () => {
    await mountSelector(sliceShowing([NDVI], ['tStart']))
    await showOptions()

    expect(options().map(option => option.textContent)).toEqual(['ndvi'])
})

const sliceShowing = (templates, segmentBands = ['tStart', 'tBreak']) => ({
    id: 'slice-1',
    type: 'CCDC_SLICE',
    ui: {
        initialized: true,
        sourceEvidence: {
            sourceKey: 'RECIPE_REF:ccdc-1',
            status: 'OBSERVED',
            segments: {
                bands: ['ndvi_coefs', ...segmentBands],
                baseBands: [{name: 'ndvi', measures: ['value']}],
                segmentBands: segmentBands.map(name => ({name})),
                visualizations: templates
            }
        }
    },
    model: {
        source: {type: 'RECIPE_REF', id: 'ccdc-1'},
        date: {dateType: 'SINGLE', date: '2020-06-01'},
        options: {gapStrategy: 'MASK', harmonics: 3}
    }
})

const mountSelector = async recipe => {
    const initialState = {
        process: {loadedRecipes: {[recipe.id]: recipe}, tabs: []},
        dimensions: {width: 1024, height: 768}
    }
    const store = installStore(createStore((state = initialState, action) => action.reduce?.(state) ?? state), {
        load$: () => NEVER
    })
    const selected = []
    const mapArea = {area: 'center', updateLayerConfig: ({visParams}) => selected.push(visParams)}
    const availableBands = Object.fromEntries(outputBandsOf(recipe).map(name => [name, {dataType: {arrayDimensions: 0}}]))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(createElement(Provider, {store},
        createElement(PortalContainer),
        createElement(EventShield, null,
            createElement(Recipe, {id: recipe.id},
                createElement(MapAreaContext, {mapArea},
                    createElement(LayerSourceStatus, {status: {}},
                        createElement(CCDCSliceImageLayer, {
                            currentRecipe: recipe,
                            recipe,
                            source: {id: 'this-recipe'},
                            imageOutput: {availableBands}
                        })
                    )
                )
            )
        )
    )))
    return selected
}

const showOptions = () =>
    act(async () => container.querySelector('input').click())

const options = () => [...document.querySelectorAll('[data-hook="option"]')]
