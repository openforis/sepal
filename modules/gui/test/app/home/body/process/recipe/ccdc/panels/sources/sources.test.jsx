import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {Sources} from '~/app/home/body/process/recipe/ccdc/panels/sources/sources'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Which breakpoint bands the CCDC sources panel offers, and where the classifier-derived ones come from.
//
// They are offered in the simple view, while the classification that produces them is selected under More.
// So opening the panel on a saved classification has to read it, whichever view is showing.
//
// The pane, its form and the band vocabulary are real. The recipe read is controlled by each case.

stubMessages((key, args) => [key, ...(args ? Object.values(args) : [])].join(' '))
// Every read is recorded, so a read nobody asked for is visible.
stubPanelApi(() => ({recipe: {load$: id => recipeRead(id)}}))
stubPanelFunctions(Notifications, {error: () => {}})

const recipeRead = recipeId => {
    read.push(recipeId)
    return load$(recipeId)
}

const RECIPE = 'ccdc-1'
const CLASSIFICATION = 'classification-1'
const REGRESSION = 'process.classification.bands.regression'
const PROBABILITY = 'process.classification.bands.probability Forest'
// A band the data set itself supplies, so an empty option list cannot pass for a withdrawn classifier.
const ORDINARY_BAND = 'blue'

describe('the breakpoint bands a saved classification contributes', () => {
    it('are offered in the simple view with the classification selector hidden', async () => {
        const held = new Subject()
        await open({classification: CLASSIFICATION}, {load$: () => held})
        await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === 'button.less').click())

        expect(container.querySelector('[data-label="process.ccdc.panel.sources.form.classification.label"]')).toBeNull()
        await act(async () => {
            held.next(classificationRecipe())
            held.complete()
        })

        expect(offeredBands()).toEqual(expect.arrayContaining([REGRESSION, PROBABILITY]))
        expect(read).toEqual([CLASSIFICATION])
    })

    it('are not offered when no classification was saved, while the ordinary bands are', async () => {
        await open({})

        expect(offeredBands()).not.toContain(REGRESSION)
        expect(offeredBands()).not.toContain(PROBABILITY)
        expect(offeredBands()).toContain(ORDINARY_BAND)
    })

    it('are withdrawn when the classification is cleared', async () => {
        await open({classification: CLASSIFICATION})
        expect(offeredBands()).toEqual(expect.arrayContaining([REGRESSION, PROBABILITY]))

        await clearClassification()

        expect(offeredBands()).not.toContain(REGRESSION)
        expect(offeredBands()).not.toContain(PROBABILITY)
        expect(offeredBands()).toContain(ORDINARY_BAND)
    })

    it('are not restored by a read that was still in flight when it was cleared', async () => {
        const held = new Subject()
        await open({classification: CLASSIFICATION}, {load$: () => held})

        await clearClassification()
        await act(async () => {
            held.next(classificationRecipe())
            held.complete()
        })

        expect(offeredBands()).not.toContain(REGRESSION)
        expect(offeredBands()).not.toContain(PROBABILITY)
    })
})

const offeredBands = () => [...document.querySelectorAll('button')]
    .map(button => button.textContent)
    .filter(label => label)

// The control the user clicks to clear a selection, found by the icon that names it.
const clearClassification = () => act(async () => {
    const clearButton = document.querySelector('[data-icon="xmark"]')?.closest('button')
    expect(clearButton, 'the selector offers no way to clear').toBeDefined()
    clearButton.click()
})

const classificationRecipe = () => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {legend: {entries: [{value: 1, label: 'Forest'}]}, classifier: {type: 'RANDOM_FOREST'}}
})

let root, container, store, read, load$

beforeEach(() => {
    read = []
    load$ = () => of(classificationRecipe())
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

// A cold cache: nothing is loaded, so the read Sources hold is what reaches the record.
const open = async ({classification}, {load$: reads} = {}) => {
    if (reads) {
        load$ = reads
    }
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {
            loadedRecipes: {[RECIPE]: {
                id: RECIPE,
                type: 'CCDC',
                ui: {initialized: true},
                model: {
                    sources: {
                        dataSetType: 'OPTICAL',
                        dataSets: {LANDSAT: ['LANDSAT_8']},
                        cloudPercentageThreshold: 100,
                        classification,
                        breakpointBands: []
                    },
                    options: {corrections: ['SR']}
                }
            }},
            recipes: [{id: CLASSIFICATION, name: 'A classification', type: 'CLASSIFICATION'}],
            folders: [],
            tabs: []
        }
    }
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <PortalContainer/>
            <PortalContainer id='sources-panel'/>
            <PortalContext id='sources-panel'>
                <EventShield>
                    <PanelRecipe id={RECIPE}>
                        <Sources/>
                    </PanelRecipe>
                </EventShield>
            </PortalContext>
        </Provider>
    ))
    await openPanel(RECIPE, 'sources')
}
