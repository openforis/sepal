import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import changeAlerts from '~/app/home/body/process/recipe/changeAlerts/changeAlerts'
import {ChangeAlertsToolbar} from '~/app/home/body/process/recipe/changeAlerts/panels/changeAlertsToolbar'
import * as chartPixelModule from '~/app/home/body/process/recipe/changeAlerts/panels/chartPixel'
import * as chartPixelButtonModule from '~/app/home/body/process/recipe/charts/chartPixelButton'
import * as retrieveButtonModule from '~/app/home/body/process/recipe/retrieve/retrieveButton'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {SplitContext} from '~/widget/split/splitContext'
import {TabContext} from '~/widget/tabs/tabContext'
import toolbarButtonStyles from '~/widget/toolbar/toolbarButton.module.css'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {observedSegmentsAsset, segmentsAssetMetadata} from '../observedReference.test.fixtures'

// What the toolbar offers over a source it has a description of, and over one it does not, and which of its sections it
// marks when the requirements hold one back. A read that failed leaves nothing to chart or export, however much
// configuration the recipe carries. The toolbar, wizard, section buttons and requirement reads are the real ones, over a
// real store and source runtime; the chart and Retrieve buttons, whose availability is read from the evidence of the
// whole source chain, are stood in for by buttons showing whether the toolbar disables them.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const REFERENCE = {type: 'ASSET', id: 'users/x/segments'}
const BROKEN_REFERENCE = {type: 'ASSET', id: 'users/x/broken'}
const SEGMENTS = segmentsAssetMetadata({band: 'ndvi'})
const WITHOUT_TIMING = {
    type: 'Image',
    bandNames: ['ndvi_rmse'],
    bands: [{id: 'ndvi_rmse', data_type: {type: 'PixelType', precision: 'double', dimensions: 1}}],
    properties: {}
}

const earthEngine = {failing: false}

stubPanelApi(() => ({
    gee: {
        assetMetadata$: ({asset}) => earthEngine.failing
            ? throwError(() => new Error('Earth Engine unreachable'))
            : of(asset === BROKEN_REFERENCE.id ? WITHOUT_TIMING : SEGMENTS),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        bands$: ({asset, includeProperties}) => {
            if (earthEngine.failing) {
                return throwError(() => new Error('Earth Engine unreachable'))
            }
            const {bands, properties} = asset === BROKEN_REFERENCE.id ? WITHOUT_TIMING : SEGMENTS
            const described = bands.map(({id, data_type: {dimensions}}) => ({name: id, arrayDimensions: dimensions}))
            return of(includeProperties ? {bands: described, properties} : described)
        }
    },
    recipe: {save$: () => new Subject(), load$: () => new Subject(), loadAll$: () => of([])}
}))
stubMessages(key => [key].flat().join('.'))
registerPanelRecipeTypes(() => [changeAlerts()])
stubPanelFunctions(chartPixelModule, {ChartPixel: () => <output aria-label='chart'/>})
stubPanelFunctions(chartPixelButtonModule, {
    ChartPixelButton: ({disabled}) => <button aria-label='chart-pixel' disabled={disabled}/>
})
stubPanelFunctions(retrieveButtonModule, {
    RetrieveButton: ({disabled}) => <button aria-label='retrieve' disabled={disabled}/>
})

let root, container

beforeEach(() => {
    earthEngine.failing = false
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('an initialized recipe', () => {
    it('offers the chart and Retrieve while its source is described', async () => {
        await render(alerts({evidence: observedSegmentsAsset(REFERENCE, SEGMENTS)}))

        expect(button('chart-pixel').disabled).toBe(false)
        expect(button('retrieve').disabled).toBe(false)
        expect(container.querySelector('output')).not.toBeNull()
    })

    it('offers neither once a read of that source has failed', async () => {
        earthEngine.failing = true

        await render(alerts({evidence: {sourceKey: observedSegmentsAsset(REFERENCE, SEGMENTS).sourceKey, status: 'UNAVAILABLE'}}))

        expect(button('chart-pixel').disabled).toBe(true)
        expect(button('retrieve').disabled).toBe(true)
        expect(container.querySelector('output')).toBeNull()
    })
})

describe('a section held back by its source', () => {
    it.each([
        ['a reference with no timing bands', ['reference', 'sources'], {reference: BROKEN_REFERENCE, evidence: observedSegmentsAsset(BROKEN_REFERENCE, WITHOUT_TIMING)}],
        ['a period that does not last', ['date'], {date: {monitoringDuration: 0}}],
        ['data sets that do not cover the period', ['sources'], {sources: {dataSets: {LANDSAT: ['LANDSAT_9']}}, date: {monitoringEnd: '2015-01-01'}}]
    ])('marks only the sections held back by %s', async (_case, sections, held) => {
        await render(alerts(held))

        expect(markedSections()).toEqual(sections.map(section => `process.changeAlerts.panel.${section}.button`))
    })
})

const markedSections = () => [...container.querySelectorAll('button')]
    .filter(({className}) => className.includes(toolbarButtonStyles.error))
    .map(({textContent}) => textContent)

const button = label => container.querySelector(`button[aria-label='${label}']`)

const alerts = ({reference = REFERENCE, date, sources, evidence = observedSegmentsAsset(reference, SEGMENTS)}) => ({
    id: 'alerts-1',
    type: 'CHANGE_ALERTS',
    model: {
        reference,
        date: {
            monitoringEnd: '2024-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months',
            calibrationDuration: 3, calibrationDurationUnit: 'months',
            ...date
        },
        sources: {band: 'ndvi', dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_8']}, ...sources},
        options: {corrections: ['SR']},
        changeAlertsOptions: {minConfidence: 5, numberOfObservations: 3, minNumberOfChanges: 3}
    },
    ui: {initialized: true, sourceEvidence: evidence}
})

const render = async recipe => {
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {loadedRecipes: {[recipe.id]: recipe}, tabs: [{id: recipe.id}], recipes: []}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <ActivationContext id='root'>
                <SourceRuntimeProvider>
                    <Recipe id={recipe.id}>
                        <TabContext id={recipe.id} busyIn$={new Subject()}>
                            <EventShield>
                                <PortalContainer/>
                                <PortalContainer id='panels'/>
                                <PortalContext id='panels'>
                                    <SplitContext.Provider value={{container, mode: 'grid', maximize: null}}>
                                        <ChangeAlertsToolbar/>
                                    </SplitContext.Provider>
                                </PortalContext>
                            </EventShield>
                        </TabContext>
                    </Recipe>
                </SourceRuntimeProvider>
            </ActivationContext>
        </Provider>
    ))
    for (let i = 0; i < 20; i++) {
        await act(async () => {})
    }
}
