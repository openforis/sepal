import {act, useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {isObservable, of, ReplaySubject, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {ccdcMeasures, ccdcOutputBands} from '#sepal/recipe/type/ccdc'
import {default as ccdc} from '~/app/home/body/process/recipe/ccdc/ccdc'
import {Retrieve as CcdcRetrieve} from '~/app/home/body/process/recipe/ccdc/panels/retrieve/retrieve'
import {Retrieve as SliceRetrieve} from '~/app/home/body/process/recipe/ccdcSlice/panels/retrieve/retrieve'
import {sliceObservation} from '~/app/home/body/process/recipe/ccdcSlice/sliceObservation'
import {Retrieve as ClassificationRetrieve} from '~/app/home/body/process/recipe/classification/panels/retrieve/retrieve'
import {maskingObservation} from '~/app/home/body/process/recipe/masking/maskingSourceEvidence'
import {Retrieve} from '~/app/home/body/process/recipe/masking/panels/retrieve/retrieve'
import {getPreSetVisualizations} from '~/app/home/body/process/recipe/masking/visualizations'
import {Retrieve as OpticalRetrieve} from '~/app/home/body/process/recipe/opticalMosaic/panels/retrieve/retrieve'
import {Retrieve as PhenologyRetrieve} from '~/app/home/body/process/recipe/phenology/panels/retrieve/retrieve'
import {Retrieve as RegressionRetrieve} from '~/app/home/body/process/recipe/regression/panels/retrieve/retrieve'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import * as assetDestination from '~/app/home/body/process/recipe/retrieve/assetDestination'
import {assessRetrieveSelection, readRetrieveOutput} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'
import * as workspaceDestination from '~/app/home/body/process/recipe/retrieve/workspaceDestination'
import {SourceEvidenceSync} from '~/app/home/body/process/recipe/sources/sourceEvidenceSync'
import * as folderActions from '~/app/home/body/process/recipeList/folderActions'
import {SourceRuntimeProvider, withSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import * as tooltip from '~/widget/tooltip'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {bandsAnswer} from '~test/app/home/body/process/sourceRuntime/bandsAnswer.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {useRetrieveDelivery} from '../../../retrieve/retrieveDelivery.test.fixtures'

// Retrieving through Masking the way a user does: the bands the panel's own output resolution describes are
// shown by the real band control, clicked, and applied through the real Retrieve panel, form, activation and
// submission. Earth Engine, recipe reads and the task service are the substitutes; the asset and Workspace
// destination widgets, which check Earth Engine and the user's files, are not rendered.

const geeReads = []
// What Earth Engine answers for a band request, where the scenario needs one observed.
const observed = {answer: null}
const listed = {recipes: []}

stubPanelApi(() => ({
    gee: {
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        bands$: args => {
            geeReads.push(args)
            const answer = observed.answer?.(args)
            if (!answer) {
                return throwError(() => new Error('Earth Engine is not observed here'))
            }
            // A scenario that controls WHEN the answer arrives hands back its own observable.
            return isObservable(answer) ? answer : of(answer)
        },
        assetMetadata$: args => {
            geeReads.push(args)
            return of({bandNames: [], properties: {}})
        }
    },
    recipe: {
        load$: id => throwError(() => new Error(`Unexpected recipe load: ${id}`)),
        // Storage lists what the session lists: nothing is saved elsewhere while a panel is open here.
        loadAll$: () => of(listed.recipes)
    }
}))
const delivery = useRetrieveDelivery()
const rememberFolderDefaults = vi.fn()
stubPanelFunctions(folderActions, {rememberFolderDefaults})
beforeEach(() => rememberFolderDefaults.mockClear())
// The key stands for the message, with any values it names appended, so a message that has to identify
// something is asserted on what it identifies rather than on which key it used.
stubMessages((key, values) => [
    Array.isArray(key) ? key.join('.') : key,
    ...Object.values(values || {})
].join(' '))
// The one destination widget that checks Earth Engine: it names the asset, picks a strategy and reports that
// its check has settled. Array bands can only go to Earth Engine, so a CCDC export needs it.
stubPanelFunctions(assetDestination, {
    AssetDestination: ({assetInput, strategyInput, onValidityCheckChange}) => {
        useEffect(() => {
            assetInput.set('users/x/segments')
            strategyInput.set('fail')
        }, [])
        // Its check settles whenever the panel asks it again, as a settled check does.
        useEffect(() => onValidityCheckChange(false))
        return null
    }
})
// The Workspace destination widget shows its label, names an empty folder and reports that its check has settled.
stubPanelFunctions(workspaceDestination, {
    WorkspaceDestination: ({label, workspacePathInput, onValidityCheckChange}) => {
        useEffect(() => {
            workspacePathInput.set('downloads/export')
        }, [])
        useEffect(() => {
            onValidityCheckChange?.(false)
        })
        return label
    }
})
stubPanelFunctions(tooltip, {Tooltip: ({children}) => children})
// The registry as production wires Masking's and CCDC's entries; every other type the scenarios hold is a bare one.
registerPanelRecipeTypes(() => [
    {id: 'MASKING', imageSource: true, getPreSetVisualizations},
    ccdc(),
    ...BARE_TYPES.map(id => ({id, getDateRange: () => [], getPreSetVisualizations: () => []}))
])

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// The panel's own minimum, matched here rather than imported: a change to it must be a deliberate change to
// these expectations too.
const FOR_SUBMISSION = true
const MINIMUM_LOADING_MS = 500
const PAST_MINIMUM_MS = MINIMUM_LOADING_MS + 50

const opticalForExport = () => ({...MOSAIC, title: 'Optical mosaic', ui: {retrieve: {destination: 'GEE', bands: ['nir', 'red']}}})

it('dispatches an Optical Mosaic through Apply and reports a service rejection after close', async () => {
    const recipe = opticalForExport()
    const response = new Subject()
    delivery.response = response
    await open({recipes: [recipe], id: recipe.id, Panel: OpticalRetrieve, observation: null})
    const unsubscribe = onOptionsSaved(recipe.id, () => store.dispatch(editAction(recipe.id, {title: 'Optical mosaic at Apply'})))

    await click('process.retrieve.apply')
    unsubscribe()

    expect(panelOpen()).toBe(false)
    expect(delivery.tasks).toHaveLength(1)
    expect(delivery.tasks[0]).toMatchObject({
        operation: 'image.GEE',
        params: {
            title: 'process.retrieve.form.task.GEE Optical mosaic at Apply',
            image: {bands: {selection: ['red', 'nir']}, pyramidingPolicy: {red: 'mean', nir: 'mean'}}
        }
    })
    expect(eventNames()).toContain('submit_task')
    expect(delivery.notifications).toEqual([])

    await act(async () => root.unmount())
    root = null
    response.error({response: {message: 'export quota exceeded'}})

    expect(delivery.notifications).toEqual([{message: 'process.retrieve.error.submit', error: 'export quota exceeded'}])
})

it('refuses the Optical Mosaic export when evidence expires as the options are saved', async () => {
    const recipe = opticalForExport()
    await open({recipes: [recipe], id: recipe.id, Panel: OpticalRetrieve, observation: null})
    const listing = store.getState().process.recipeListing
    const unsubscribe = onOptionsSaved(recipe.id, () => store.dispatch(withListing({...listing, checkedAt: 0})))

    await click('process.retrieve.apply')
    unsubscribe()

    expect(store.getState().process.loadedRecipes[recipe.id].ui.retrieve.assetId).toBe('users/x/segments')
    expect(delivery.tasks).toEqual([])
    expect(eventNames()).not.toContain('submit_task')
    expect(delivery.notifications).toEqual([{message: 'process.retrieve.error.imageOutput'}])
})

describe('applying a CCDC Slice', () => {
    it.each(['Apply', 'Enter'])('rechecks the session at %s before saving the form', async gesture => {
        const recipe = {
            id: 'slice-1', type: 'CCDC_SLICE', title: 'A slice',
            model: {
                source: {type: 'RECIPE_REF', id: CCDC.id},
                date: {dateType: 'SINGLE', date: '2020-01-01'},
                options: {gapStrategy: 'MASK', harmonics: 3}
            },
            ui: {retrieve: {destination: 'GEE', baseBands: ['ndvi'], bandTypes: ['value'], segmentBands: []}}
        }
        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))
        await open({recipes: [recipe, CCDC], id: recipe.id, Panel: SliceRetrieve, observation: null})
        await click('process.ccdcSlice.panel.retrieve.form.segmentBands.tStart.label')
        const saved = () => store.getState().process.loadedRecipes[recipe.id].ui.retrieve
        const listing = store.getState().process.recipeListing
        const apply = buttons().find(button => button.textContent === 'process.ccdcSlice.panel.retrieve.apply')
        expect(apply.disabled).toBe(false)
        const submitForm = () => gesture === 'Apply' ? apply.click()
            : apply.closest('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}))

        await act(async () => {
            store.dispatch(withListing({...listing, checkedAt: 0}))
            submitForm()
        })

        expect(saved().segmentBands).toEqual([])
        expect(panelOpen()).toBe(true)
        expect(delivery.tasks).toEqual([])

        await act(async () => store.dispatch(withListing(listing)))
        await act(async () => submitForm())

        expect(saved().segmentBands).toEqual(['tStart'])
        expect(panelOpen()).toBe(false)
        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image).toMatchObject({
            bands: {selection: ['ndvi', 'tStart']},
            pyramidingPolicy: {ndvi: 'mean', tStart: 'mean'}
        })
    })
})

describe('remembering a Retrieve destination', () => {
    const folder = {id: 'folder-1', name: 'Kenya', defaultWorkspaceFolder: 'kept/workspace'}

    it.each([
        ['Mosaic', true],
        ['CCDC Slice', true],
        ['CCDC Slice', false]
    ])('submits %s with folder data loaded: %s', async (type, loaded) => {
        const isSlice = type === 'CCDC Slice'
        const recipe = isSlice ? {
            id: 'slice-1', type: 'CCDC_SLICE', title: 'A slice',
            model: {
                source: {type: 'RECIPE_REF', id: CCDC.id},
                date: {dateType: 'SINGLE', date: '2020-01-01'},
                options: {gapStrategy: 'MASK', harmonics: 3}
            },
            ui: {retrieve: {destination: 'GEE', baseBands: ['ndvi'], bandTypes: ['value'], segmentBands: []}}
        } : opticalForExport()
        recipe.folderId = folder.id
        if (isSlice) {
            observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))
        }

        await open({
            recipes: isSlice ? [recipe, CCDC] : [recipe],
            id: recipe.id,
            Panel: isSlice ? SliceRetrieve : OpticalRetrieve,
            observation: null,
            folders: loaded ? [folder] : null
        })
        await click(isSlice ? 'process.ccdcSlice.panel.retrieve.apply' : 'process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(rememberFolderDefaults.mock.calls).toEqual(loaded ? [[folder.id, {
            defaultAssetFolder: 'users/x',
            defaultWorkspaceFolder: 'kept/workspace'
        }]] : [])
    })
})

describe('a saved CCDC Slice selection once the slice has answered', () => {
    const sliceSaving = retrieve => ({
        id: 'slice-1', type: 'CCDC_SLICE', title: 'A slice',
        model: {
            source: {type: 'RECIPE_REF', id: CCDC.id},
            date: {dateType: 'SINGLE', date: '2020-01-01'},
            options: {gapStrategy: 'MASK', harmonics: 3}
        },
        ui: {retrieve: {destination: 'GEE', segmentBands: [], ...retrieve}}
    })
    const openSlice = slice => open({recipes: [slice, CCDC], id: slice.id, Panel: SliceRetrieve, observation: sliceObservation})
    const sliceBands = () => delivery.tasks.map(({params}) => params.image.bands.selection)

    it('lets go of the base bands and measures it no longer offers, and submits the rest', async () => {
        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

        await openSlice(sliceSaving({baseBands: ['ndvi', 'ghost'], bandTypes: ['value', 'coefs'], segmentBands: ['tStart']}))
        await click('process.ccdcSlice.panel.retrieve.apply')

        expect(sliceBands()).toEqual([['ndvi', 'tStart']])
    })

    it('is left as saved through a failed read of the slice, submitting nothing until it answers', async () => {
        const failing = answering()
        const saved = sliceSaving({baseBands: ['ndvi'], bandTypes: ['value'], segmentBands: ['tStart']})

        await openSlice(saved)
        await failing.fail()
        await click('process.ccdcSlice.panel.retrieve.apply')

        expect(delivery.tasks).toEqual([])

        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))
        await editRecipe(CCDC.id, {model: {...CCDC.model, revised: true}})
        await click('process.ccdcSlice.panel.retrieve.apply')

        expect(sliceBands()).toEqual([['ndvi', 'tStart']])
    })
})

describe('retrieving a generated index from Masking over an optical mosaic', () => {
    it('shows the index in the band control, and submits it once clicked and applied', async () => {
        await open()

        await click('nbr')
        await click('process.retrieve.form.destination.DRIVE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['nbr']})
        expect(geeReads).toEqual([])
    })
})

// The collection this Asset recipe filters is read as its first image, which holds red alone. What the recipe
// provides, and so what Retrieve offers, is what its own configured image holds.
describe('retrieving from Masking over an Asset recipe that filters its collection', () => {
    it('shows the band the filter leaves, and submits it once clicked and applied', async () => {
        observed.answer = ({asset}) => asset
            ? [{name: 'red', arrayDimensions: 0}]
            : [{name: 'red', arrayDimensions: 0}, {name: 'nir', arrayDimensions: 0}]

        await open({recipes: [MASKED_ASSET, ASSET_RECIPE], id: MASKED_ASSET.id})

        await click('nir')
        await click('process.retrieve.form.destination.DRIVE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['nir']})
    })
})

// CCDC fits only the measures it is asked for, so the image it builds unrequested holds the breakpoint
// measures alone. What Retrieve may offer is the catalogue CCDC declares.
describe('retrieving a CCDC measure it does not break on, through Masking', () => {
    it('shows it in the band control, and submits the physical bands in CCDC\'s order once clicked and applied', async () => {
        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

        await open({recipes: [MASKED_CCDC, CCDC], id: MASKED_CCDC.id})

        await click('red_coefs')
        await click('tStart')
        await click('process.retrieve.form.destination.GEE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart', 'red_coefs']})
    })

    // Masking preserves what CCDC declares of its bands; its own fallback never reaches an array band.
    it('exports each under the policy CCDC declares', async () => {
        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

        await open({recipes: [MASKED_CCDC, CCDC], id: MASKED_CCDC.id})
        await click('red_coefs')
        await click('tStart')
        await click('process.retrieve.form.destination.GEE')
        await click('process.retrieve.apply')

        expect(delivery.tasks[0].params.image.pyramidingPolicy).toEqual({red_coefs: 'sample', tStart: 'sample'})
    })
})

// What Retrieve offers is what the resolution in flight eventually describes - never the band names copied
// into the model when the source was selected, which nothing has verified since.
describe('a saved band snapshot that disagrees with the catalogue', () => {
    const STALE = 'stale_coefs'

    const staleSnapshot = (bands = ['tStart', STALE]) => ({
        ...MASKED_CCDC,
        model: {...MASKED_CCDC.model, imageToMask: {...MASKED_CCDC.model.imageToMask, bands}}
    })

    const catalogue = () => ccdcOutputBands(ccdcMeasures({model: CCDC.model}))

    it('offers none of its names while the resolution is still in flight', async () => {
        const answer = answering()

        await open({recipes: [staleSnapshot(), CCDC], id: MASKED_CCDC.id})

        expect(offers(STALE)).toBe(false)
        expect(offers('tStart')).toBe(false)

        await answer.arrive(catalogue())

        expect(offers('tStart')).toBe(true)
        expect(offers(STALE)).toBe(false)
    })

    it('submits nothing while the resolution is still in flight', async () => {
        answering()

        await open({recipes: [staleSnapshot(), CCDC], id: MASKED_CCDC.id})
        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })

    it('keeps the saved selection through loading and submits exactly it once resolved', async () => {
        const answer = answering()
        const saved = {
            ...staleSnapshot(['tStart']),
            ui: {retrieve: {destination: 'GEE', bands: ['tStart', 'red_coefs']}}
        }

        await open({recipes: [saved, CCDC], id: MASKED_CCDC.id})
        await answer.arrive(catalogue())
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart', 'red_coefs']})
    })

    it('drops a saved band the catalogue does not hold once it answers, and submits the rest', async () => {
        const answer = answering()
        const saved = {
            ...staleSnapshot(),
            ui: {retrieve: {destination: 'GEE', bands: ['tStart', STALE]}}
        }

        await open({recipes: [saved, CCDC], id: MASKED_CCDC.id})
        await answer.arrive(catalogue())

        expect(shown()).not.toContain('process.retrieve.form.bands.unavailable')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart']})
    })

    // A failure shows nothing about which bands exist, so the next answer is what decides the selection.
    it('keeps the saved selection through a failed resolution', async () => {
        const failing = answering()
        const saved = {
            ...staleSnapshot(['tStart']),
            ui: {retrieve: {destination: 'GEE', bands: ['tStart', 'red_coefs']}}
        }

        await open({recipes: [saved, CCDC], id: MASKED_CCDC.id})
        await failing.fail()
        const answer = answering()
        await editRecipe(MASKED_CCDC.id, {model: {...saved.model, imageMask: {type: 'RECIPE_REF', id: CCDC.id, revised: true}}})
        await answer.arrive(catalogue())
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart', 'red_coefs']})
    })

    it('offers nothing and explains itself when the resolution fails', async () => {
        const answer = answering()

        await open({recipes: [staleSnapshot(), CCDC], id: MASKED_CCDC.id})
        await answer.fail()

        expect(offers(STALE)).toBe(false)
        expect(offers('tStart')).toBe(false)
        expect(shown()).toContain('process.retrieve.error.imageOutput')
        expect(shown()).not.toContain('Earth Engine is unreachable')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })

    // The user edits the recipe while an answer is outstanding. The replacement resolves from configuration
    // alone, and the answer to the question that was replaced can no longer describe anything.
    it('lets no superseded answer reach the replacement', async () => {
        const answer = answering()
        const masked = staleSnapshot()

        await open({recipes: [masked, CCDC, MOSAIC], id: masked.id})
        await editRecipe(masked.id, {
            model: {...masked.model, imageToMask: {type: 'RECIPE_REF', id: MOSAIC.id}}
        })
        await answer.arrive(catalogue())

        expect(offers('nbr')).toBe(true)
        expect(offers('red_coefs')).toBe(false)
        expect(offers(STALE)).toBe(false)
    })
})

// Once the catalogue has answered, a selected band it does not hold is no longer a choice, and goes from the
// selection. The bands still offered stay selected; nothing is chosen in its place.
describe('a selected band the catalogue does not hold', () => {
    const MISSING = 'red_coefs'

    const saved = bands => ({...MASKED_CCDC, ui: {retrieve: {destination: 'GEE', bands}}})

    const withoutRed = () => ccdcOutputBands(['ndvi'])
    const withRed = () => ccdcOutputBands(['ndvi', 'red'])

    const opened = async (bands = ['tStart', MISSING]) => {
        observed.answer = () => withoutRed()
        await open({recipes: [saved(bands), CCDC], id: MASKED_CCDC.id})
    }

    it('goes silently, and the bands still offered are submitted', async () => {
        await opened()

        expect(shown()).not.toContain('process.retrieve.form.bands.unavailable')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart']})
    })

    it('stays gone when the catalogue holds it again', async () => {
        await opened()

        observed.answer = () => withRed()
        await editRecipe(MASKED_CCDC.id, {model: {...MASKED_CCDC.model, imageMask: {type: 'RECIPE_REF', id: CCDC.id, revised: true}}})
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart']})
    })

    // An empty selection is not "all bands": the user chooses again.
    it('leaves nothing selected when it was the only band, and blocks until one is chosen', async () => {
        await opened([MISSING])

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])

        await click('ndvi_coefs')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['ndvi_coefs']})
    })
})

describe('retrieving from a Classification whose classifier changes', () => {
    const saved = {
        ...CLASSIFICATION,
        ui: {retrieve: {destination: 'GEE', bands: ['class', 'regression']}}
    }

    const toSvm = () => editRecipe(CLASSIFICATION.id, {
        model: {...CLASSIFICATION.model, classifier: {type: 'SVM'}}
    })

    it('drops the regression SVM does not provide, keeping the class, which it submits', async () => {
        await open({recipes: [saved, MOSAIC], id: CLASSIFICATION.id, Panel: ClassificationRetrieve})

        await toSvm()

        expect(offers('regression')).toBe(false)
        expect(shown()).not.toContain('process.retrieve.form.bands.unavailable')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['class']})
        expect(delivery.tasks[0].params.image.pyramidingPolicy).toEqual({class: 'mode'})
    })
})

// A band Phenology never offers - one of the arrays it builds its metrics from - saved beside ones it does.
describe('retrieving from a Phenology with a saved band it does not offer', () => {
    it('drops that band and submits the rest', async () => {
        const saved = {...PHENOLOGY, ui: {retrieve: {destination: 'GEE', bands: ['segment_1', 'background']}}}

        await open({recipes: [saved], id: PHENOLOGY.id, Panel: PhenologyRetrieve})
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['background']})
        expect(geeReads).toEqual([])
    })
})

// A panel that retrieves all bands says so whatever its saved form holds.
describe('retrieving from a Regression, which has no band choice', () => {
    it('submits every band, ignoring a stale manual selection saved beside it', async () => {
        const saved = {...REGRESSION, ui: {retrieve: {destination: 'GEE', useAllBands: false, bands: ['ghost']}}}

        await open({recipes: [saved, MOSAIC], id: REGRESSION.id, Panel: RegressionRetrieve, observation: null})
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['regression']})
    })
})

describe('retrieving CCDC measures', () => {
    const catalogue = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

    const retrieving = (measures, ccdc = CCDC) => ({...ccdc, ui: {retrieve: {destination: 'GEE', bands: measures}}})

    const onSentinel2 = ccdc => ({...ccdc, model: {...ccdc.model, sources: {...ccdc.model.sources, dataSets: {SENTINEL_2: ['SENTINEL_2']}}}})

    // Thermal is carried by Landsat and not by Sentinel-2.
    it('drops a saved measure the collection no longer carries, and submits the rest', async () => {
        observed.answer = catalogue
        const saved = onSentinel2(retrieving(['red', 'thermal']))

        await open({recipes: [saved], id: CCDC.id, Panel: CcdcRetrieve})
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual(['red'])
    })

    // A breakpoint band is the recipe's configuration, not a saved choice: Retrieve is withdrawn for it, and Sources says
    // why.
    it('closes once its collection no longer carries a breakpoint band, naming Sources', async () => {
        observed.answer = catalogue
        const breakingOnThermal = {...CCDC, model: {...CCDC.model, sources: {...CCDC.model.sources, breakpointBands: ['thermal']}}}
        await open({recipes: [retrieving(['red'], breakingOnThermal)], id: CCDC.id, Panel: CcdcRetrieve})
        expect(offers('red')).toBe(true)
        expect(panelOpen()).toBe(true)

        await editRecipe(CCDC.id, {model: onSentinel2(breakingOnThermal).model})

        expect(panelOpen()).toBe(false)
        expect(retrieveGate(CCDC.id)).toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET', section: CCDC_SOURCES})
    })

    // A MEDOID collection keeps each scene's acquisition dates; they are metadata, not measures to fit.
    describe('over a MEDOID collection', () => {
        const medoid = ccdc => ({...ccdc, model: {...ccdc.model, options: {...ccdc.model.options, compose: 'MEDOID'}}})

        it('offers its spectral measures, and none of the acquisition dates', async () => {
            observed.answer = catalogue

            await open({recipes: [medoid(CCDC)], id: CCDC.id, Panel: CcdcRetrieve})

            expect(offers('red')).toBe(true)
            expect(['unixTimeDays', 'dayOfYear', 'daysFromTarget'].filter(offers)).toEqual([])
        })

        it('drops a saved date measure, and submits the rest', async () => {
            observed.answer = catalogue
            const saved = medoid(retrieving(['red', 'unixTimeDays']))

            await open({recipes: [saved], id: CCDC.id, Panel: CcdcRetrieve})
            await click('process.retrieve.apply')

            expect(delivery.tasks).toHaveLength(1)
            expect(delivery.tasks[0].params.image.bands).toEqual(['red'])
        })

        it('closes as it opens over a configured date breakpoint, naming Sources', async () => {
            observed.answer = catalogue
            const breakingOnDates = {...CCDC, model: {...CCDC.model, sources: {...CCDC.model.sources, breakpointBands: ['unixTimeDays']}}}
            const saved = medoid(retrieving(['red'], breakingOnDates))

            await open({recipes: [saved], id: CCDC.id, Panel: CcdcRetrieve})

            expect(panelOpen()).toBe(false)
            expect(retrieveGate(CCDC.id)).toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET', section: CCDC_SOURCES})
        })
    })
})

describe('what makes the panel resolve again', () => {
    const catalogue = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

    const resolved = async () => {
        observed.answer = catalogue
        await open({recipes: [MASKED_CCDC, CCDC], id: MASKED_CCDC.id})
        expect(offers('red_coefs')).toBe(true)
        return geeReads.length
    }

    it('keeps its choices, and asks nothing more, through panel state and a rename', async () => {
        const reads = await resolved()

        await editUi(MASKED_CCDC.id, {panelExpanded: true})
        await editRecipe(MASKED_CCDC.id, {title: 'Renamed'})

        expect(offers('red_coefs')).toBe(true)
        expect(shown()).not.toContain('process.retrieve.form.bands.loading')
        expect(geeReads).toHaveLength(reads)
    })

    it('withholds them the moment its source\'s model changes, blocks retrieval and asks again', async () => {
        const reads = await resolved()
        const answer = answering()

        await editRecipe(CCDC.id, {model: {...CCDC.model, revised: true}})

        expect(offers('red_coefs')).toBe(false)
        expect(geeReads.length).toBeGreaterThan(reads)
        // An open panel stays open: only the choices are withheld, never the form behind the opening view.
        expect(shown()).toContain('process.retrieve.form.scale')
        expect(shown()).not.toContain('process.retrieve.form.bands.loading')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])

        await answer.arrive(ccdcOutputBands(ccdcMeasures({model: CCDC.model})))

        expect(offers('red_coefs')).toBe(true)
    })

    it('resolves afresh when the panel is opened again', async () => {
        const reads = await resolved()

        act(() => root.unmount())
        await open({recipes: [MASKED_CCDC, CCDC], id: MASKED_CCDC.id})

        expect(geeReads.length).toBeGreaterThan(reads)
        expect(offers('red_coefs')).toBe(true)
    })
})

// The producer behind the mask can change while the masking recipe itself is untouched. What reaches the panel
// then is the evidence its lifecycle publishes about that source - which is where its validity comes from, not
// merely how it is presented.
describe('a change to the producer behind the mask', () => {
    const THERMAL = 'thermal_coefs'

    const catalogue = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))

    // Thermal is carried by Landsat and not by Sentinel-2, so switching the producer's data sets is a band
    // the mask can no longer offer.
    const sourcedFrom = dataSets => ({
        model: {...CCDC.model, sources: {...CCDC.model.sources, dataSets}}
    })
    const SENTINEL_2 = sourcedFrom({SENTINEL_2: ['SENTINEL_2']})
    const LANDSAT_7 = sourcedFrom({LANDSAT: ['LANDSAT_7']})

    const openSelecting = async bands => {
        observed.answer = catalogue
        const saved = {...MASKED_CCDC, ui: {retrieve: {destination: 'GEE', bands}}}
        await open({recipes: [saved, CCDC], id: MASKED_CCDC.id})
        expect(offers(THERMAL)).toBe(true)
    }

    it('withdraws a band it no longer provides, dropping it from the selection and submitting the rest', async () => {
        await openSelecting(['tStart', THERMAL])

        await editRecipe(CCDC.id, SENTINEL_2)

        expect(offers(THERMAL)).toBe(false)

        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart']})
    })

    it('withholds its choices and blocks submission when the source cannot be read again', async () => {
        await openSelecting(['tStart'])

        observed.answer = null
        await editRecipe(CCDC.id, SENTINEL_2)

        expect(offers('tStart')).toBe(false)
        expect(shown()).toContain('process.retrieve.error.imageOutput')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })

    it('offers what the producer provides once it can be read again', async () => {
        await openSelecting(['tStart'])
        observed.answer = null
        await editRecipe(CCDC.id, SENTINEL_2)
        expect(shown()).toContain('process.retrieve.error.imageOutput')

        observed.answer = catalogue
        await editRecipe(CCDC.id, LANDSAT_7)

        expect(offers(THERMAL)).toBe(true)

        await click(THERMAL)
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['tStart', THERMAL]})
    })
})

// The panel opens on a loading view rather than on an empty form that fills in. It is held for a minimum so a
// near-instant answer cannot make it flicker past, and the minimum overlaps the read rather than following it.
describe('the view a panel opens with', () => {
    const LOADING = 'process.retrieve.form.bands.loading'
    const FORM = 'process.retrieve.form.scale'

    const mountMasked = () => mountPanel({recipes: [MASKED_CCDC, CCDC], id: MASKED_CCDC.id})

    it('holds the loading view for the minimum, then reveals the whole form', async () => {
        observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))
        await mountMasked()

        expect(shown()).toContain(LOADING)
        expect(shown()).not.toContain(FORM)

        await advanceBy(MINIMUM_LOADING_MS - 50)

        expect(shown()).toContain(LOADING)

        await advanceBy(50)

        expect(shown()).not.toContain(LOADING)
        expect(shown()).toContain(FORM)
        expect(offers('red_coefs')).toBe(true)
    })

    it('waits for a read outstanding past the minimum, and blocks retrieval meanwhile', async () => {
        const answer = answering()
        await mountMasked()

        await advanceBy(PAST_MINIMUM_MS)

        expect(shown()).toContain(LOADING)
        expect(shown()).not.toContain(FORM)

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])

        await answer.arrive(ccdcOutputBands(ccdcMeasures({model: CCDC.model})))

        expect(shown()).toContain(FORM)
        expect(offers('tStart')).toBe(true)
    })

    it('shows a failure without waiting for the minimum', async () => {
        const answer = answering()
        await mountMasked()

        await answer.fail()

        expect(shown()).toContain('process.retrieve.error.imageOutput')
        expect(shown()).toContain(FORM)
        expect(shown()).not.toContain(LOADING)
    })
})

// Masking preserves a declared source's description, and with it each band's declared policy. Decided from the read
// of the session alone, as Retrieve decides it: no panel, and nothing read from Earth Engine.
describe.each([
    ['a regression', () => REGRESSION, 'regression', 'mean'],
    ['an unsupervised classification', () => CLUSTERS, 'class', 'mode'],
    ['an index change', () => INDEX_CHANGE, 'change', 'mode'],
    ['a class change', () => CLASS_CHANGE, 'confidence', 'mean'],
    ['a classification', () => CLASSIFICATION, 'class', 'mode'],
    ['a classification', () => CLASSIFICATION, 'probability_2', 'mean'],
    ['a remapping', () => REMAPPING, 'class', 'mode'],
    ['a phenology', () => PHENOLOGY, 'slope_1', 'mean'],
    ['a PyEO alerts recipe', () => PYEO_ALERTS, 'total_changes', 'sample'],
    ['a LandTrendr', () => LANDTRENDR, 'yod', 'sample'],
    ['a LandTrendr', () => LANDTRENDR, 'dur', 'sample'],
    ['a LandTrendr', () => LANDTRENDR, 'mag', 'mean'],
    ['a BAYTS alerts recipe', () => BAYTS_ALERTS, 'flag', 'sample'],
    ['a BAYTS alerts recipe', () => BAYTS_ALERTS, 'change_probability', 'sample'],
    ['a point-in-time Radar Mosaic', () => RADAR_POINT_IN_TIME, 'VV', 'mean'],
    ['a point-in-time Radar Mosaic', () => RADAR_POINT_IN_TIME, 'orbit', 'mode'],
    ['a point-in-time Radar Mosaic', () => RADAR_POINT_IN_TIME, 'dayOfYear', 'sample'],
    ['a time-scan Radar Mosaic', () => RADAR_TIME_SCAN, 'VV_const', 'mean'],
    ['a time-scan Radar Mosaic', () => RADAR_TIME_SCAN, 'VH_phase', 'sample']
])('retrieving from Masking over %s', (_source, source, band, policy) => {
    it(`exports its ${band} band to Earth Engine under ${policy}`, () => {
        const masked = maskingOver(source())
        const recipes = [masked, source(), MOSAIC, CLASSIFICATION]
        const read = readRetrieveOutput({
            state: {process: {
                loadedRecipes: Object.fromEntries(recipes.map(recipe => [recipe.id, recipe])),
                recipeListing: {checkedAt: Date.now()}
            }},
            recipeId: masked.id,
            heldFor: () => null
        })

        const {decision, requirements} = assessRetrieveSelection({
            output: read.output, pending: read.pending, names: [band], destination: 'GEE'
        }, FOR_SUBMISSION)

        expect(decision.status).toBe('RETRIEVABLE')
        expect(requirements.selectedBandNames).toEqual([band])
        expect(requirements.pyramidingPolicy).toEqual({[band]: policy})
    })
})

// Change Alerts runs only over a reference that can itself run (type/changeAlerts.js), so its reference segments asset
// is described before anything is submitted - and that is all Earth Engine is asked: neither the asset's producer nor
// any Classification is read. Its own changes keep their declared policies.
describe('retrieving from Masking over a Change Alerts recipe', () => {
    it.each([
        ['confidence', 'sample'],
        ['detection_count', 'sample']
    ])('exports its %s band to Earth Engine under %s, reading only its reference asset\'s bands', async (band, policy) => {
        observed.answer = referenceSegmentBands
        const masked = maskingOver(CHANGE_ALERTS)

        await open({recipes: [masked, CHANGE_ALERTS], id: masked.id})
        await click(band)
        await click('process.retrieve.form.destination.GEE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: [band]})
        expect(delivery.tasks[0].params.image.pyramidingPolicy).toEqual({[band]: policy})
        expect(geeReads).toEqual([REFERENCE_BANDS_READ])
    })

    it('exports to Drive with no pyramiding policy, reading only its reference asset\'s bands', async () => {
        observed.answer = referenceSegmentBands
        const masked = maskingOver(CHANGE_ALERTS)

        await open({recipes: [masked, CHANGE_ALERTS], id: masked.id})
        await click('confirmation_date')
        await click('process.retrieve.form.destination.DRIVE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['confirmation_date']})
        expect(delivery.tasks[0].params.image).not.toHaveProperty('pyramidingPolicy')
        expect(geeReads).toEqual([REFERENCE_BANDS_READ])
    })
    it('submits nothing while its reference asset cannot be described', async () => {
        const masked = maskingOver(CHANGE_ALERTS)

        await open({recipes: [masked, CHANGE_ALERTS], id: masked.id})
        await click('confirmation_date')
        await click('process.retrieve.form.destination.DRIVE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
        expect(geeReads).toEqual([REFERENCE_BANDS_READ])
    })
})

// An Asset recipe is described by observing its own image and its asset. Masking has no policy of its own, so its
// fallback reaches the scalars the description states none for, while an array is sampled.
describe('retrieving from Masking over a recipe described by observation', () => {
    const OBSERVED = [{name: 'class', arrayDimensions: 0}, {name: 'probability', arrayDimensions: 1}]

    it('offers what its source is described to hold, and exports a scalar band under the fallback', async () => {
        observed.answer = () => OBSERVED

        await open({recipes: [MASKED_ASSET, ASSET_RECIPE], id: MASKED_ASSET.id})
        await click('class')
        await click('process.retrieve.form.destination.GEE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['class']})
        expect(delivery.tasks[0].params.image.pyramidingPolicy).toEqual({class: 'mean'})
    })

    it('exports an array band to Earth Engine alone and keeps only the selected scalar style', async () => {
        observed.answer = () => [...OBSERVED, {name: 'spare', arrayDimensions: 0}]
        const selected = {id: 'scalar-style', type: 'continuous', bands: ['class'], min: [1], max: [2]}
        const array = {...selected, id: 'array-style', bands: ['probability']}
        const unselected = {...selected, id: 'unselected-style', bands: ['spare']}
        const recipe = {...MASKED_ASSET, layers: {
            userDefinedVisualizations: {'this-recipe': {selected, array, unselected}}
        }}

        await open({recipes: [recipe, ASSET_RECIPE], id: recipe.id})
        await click('class')
        await click('probability')

        expect(buttons().find(button => button.textContent === 'process.retrieve.form.destination.DRIVE').disabled).toBe(true)

        await click('process.retrieve.form.destination.GEE')
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
        expect(delivery.tasks[0].params.image).toMatchObject({
            bands: {selection: ['class', 'probability']},
            pyramidingPolicy: {class: 'mean', probability: 'sample'}
        })
        expect(delivery.tasks[0].params.image.visualizations).toEqual([selected])
    })

    it('offers nothing until its source has been described', async () => {
        answering()

        await open({recipes: [MASKED_ASSET, ASSET_RECIPE], id: MASKED_ASSET.id})

        expect(offers('class')).toBe(false)
    })
})

// Array bands can only go to Earth Engine; scalar bands go anywhere. What the panel offers and submits follows the
// selection, from one decision (retrieveDestinationCompatibility.test.js holds the rule itself).
describe('the destinations of a described output', () => {
    const MIXED = [{name: 'array', arrayDimensions: 1}, {name: 'scalar', arrayDimensions: 0}]
    const ALL = ['GEE', 'DRIVE', 'SEPAL']

    const saved = (bands, destination = 'DRIVE') => ({...MASKED_ASSET, ui: {retrieve: {destination, bands}}})
    const opening = async (answer, retrieve, args = {}) => {
        observed.answer = () => answer
        await open({recipes: [retrieve, ASSET_RECIPE], id: retrieve.id, ...args})
    }
    const enabled = () => ALL.filter(destination => {
        const button = buttons().find(button => button.textContent === `process.retrieve.form.destination.${destination}`)
        return button && !button.disabled
    })
    const submittedTo = () => delivery.tasks.map(({operation}) => operation)

    it.each([
        ['scalar bands alone', ['scalar'], ALL],
        ['an array band', ['array'], ['GEE']],
        ['an array band beside a scalar', ['scalar', 'array'], ['GEE']],
        ['no band while a verified scalar could still be chosen', [], ALL]
    ])('offers for %s the destinations that can hold it', async (_case, bands, expected) => {
        await opening(MIXED, saved(bands, 'GEE'))

        expect(enabled()).toEqual(expected)
    })

    it('offers only Earth Engine for no band when the output holds arrays alone', async () => {
        await opening([{name: 'first', arrayDimensions: 1}, {name: 'second', arrayDimensions: 2}], saved([], 'GEE'))

        expect(enabled()).toEqual(['GEE'])

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })

    it('moves a Drive selection to Earth Engine once an array band is added, and leaves it there once it is removed', async () => {
        await opening(MIXED, saved(['scalar']))
        expect(enabled()).toEqual(ALL)

        await click('array')

        expect(enabled()).toEqual(['GEE'])

        await click('array')

        expect(enabled()).toEqual(ALL)

        await click('process.retrieve.apply')

        expect(submittedTo()).toEqual(['image.GEE'])
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['scalar']})
    })

    it('submits a Drive selection to Earth Engine once an array band is added', async () => {
        await opening(MIXED, saved(['scalar']))

        await click('array')
        await click('process.retrieve.apply')

        expect(submittedTo()).toEqual(['image.GEE'])
        expect(delivery.tasks[0].params.image.bands).toEqual({selection: ['array', 'scalar']})
    })

    it('submits the scalar selection to Drive with the file dimensions its settings give', async () => {
        await opening(MIXED, saved(['scalar']))

        await click('process.retrieve.apply')

        expect(submittedTo()).toEqual(['image.DRIVE'])
        expect(delivery.tasks[0].params.image).toMatchObject({bands: {selection: ['scalar']}, fileDimensions: 2560})
        expect(delivery.tasks[0].params.image).not.toHaveProperty('pyramidingPolicy')
    })

    it('fails closed for a band of unknown dimensionality, withdrawing Retrieve rather than offering a scalar renderer', async () => {
        await opening([{name: 'unknown'}], saved(['unknown']))

        expect(panelOpen()).toBe(false)
        expect(retrieveGate(MASKED_ASSET.id)).toMatchObject({withdraw: true, code: 'SOURCE_UNSUITABLE'})
        expect(delivery.tasks).toEqual([])
    })

    it('clears a workspace export once an array band is added and no Google account offers another destination', async () => {
        await opening(MIXED, saved(['scalar'], 'SEPAL'), {googleAccount: false})
        expect(shown()).toContain('process.retrieve.form.workspacePath.label')

        await click('array')

        expect(shown()).not.toContain('process.retrieve.form.workspacePath.label')

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })

    it('offers a user without a Google account only the workspace, which an array band cannot go to', async () => {
        await opening(MIXED, saved(['array'], 'SEPAL'), {googleAccount: false})

        expect(enabled()).toEqual([])

        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])
    })
})

// A description is about the source as it was read. Once the source changes under the same id, or the credentials
// it was read under are replaced, what was described before no longer describes the current source, and pairing it
// with the session as it now stands must not authorize an export.
describe('a description of a source before it changed', () => {
    const SCALAR = [{name: 'class', arrayDimensions: 0}]
    const savedDrive = {...MASKED_ASSET, ui: {retrieve: {destination: 'DRIVE', bands: ['class']}}}
    const edited = {model: {...ASSET_RECIPE.model, dates: {type: 'DATE_RANGE', fromDate: '2021-06-01', toDate: '2022-01-01'}}}

    const openDescribed = async () => {
        observed.answer = () => SCALAR
        await open({recipes: [savedDrive, ASSET_RECIPE], id: savedDrive.id})
        expect(offers('class')).toBe(true)
    }

    it.each([
        ['its source is edited, keeping its id', () => editRecipe(ASSET_RECIPE.id, edited)],
        ['the credentials it was read under are replaced', () => replaceCredentials()]
    ])('authorizes nothing once %s, until the source is described again', async (_case, change) => {
        await openDescribed()
        const answer = answering()

        await change()
        await click('process.retrieve.apply')

        expect(delivery.tasks).toEqual([])

        await answer.arrive(SCALAR)
        await click('process.retrieve.apply')

        expect(delivery.tasks).toHaveLength(1)
    })

    // A click can land after the session changed and before anything has rendered that change, so whether the
    // description is still current is decided when Apply is clicked.
    it.each([
        ['its source is edited, keeping its id', () => editAction(ASSET_RECIPE.id, edited)],
        ['the credentials it was read under are replaced', () => credentialsAction()]
    ])('authorizes nothing when applied as %s, before anything has reacted', async (_case, change) => {
        await openDescribed()
        answering()
        const apply = buttons().find(button => button.textContent === 'process.retrieve.apply')

        await act(async () => {
            store.dispatch(change())
            apply.click()
        })

        expect(delivery.tasks).toEqual([])
    })

    it('never exports to the Drive it was saved for what the source has since become, an array it cannot hold', async () => {
        await openDescribed()
        const answer = answering()

        await editRecipe(ASSET_RECIPE.id, edited)
        await answer.arrive([{name: 'class', arrayDimensions: 1}])
        await click('process.retrieve.apply')

        expect(delivery.tasks.map(({operation}) => operation)).toEqual(['image.GEE'])
    })
})

// Workspace and Drive name the exported files by the filename prefix; the Drive folder stays named after the recipe.
describe('naming the exported files', () => {
    it.each(['SEPAL', 'DRIVE'])('offers a filename prefix for %s, the recipe\'s name until changed', async destination => {
        await open()

        await click(`process.retrieve.form.destination.${destination}`)

        expect(filenamePrefix()?.value).toBe(MASKING.title)
    })

    it('sends a prefix entered for Drive to the export and its task details, leaving the folder named after the recipe', async () => {
        await open()
        await click('nbr')

        await click('process.retrieve.form.destination.DRIVE')
        await enterFilenamePrefix('field-plots')
        await click('process.retrieve.apply')

        const {image, taskInfo} = delivery.tasks[0].params
        expect(image.filenamePrefix).toBe('field-plots')
        expect(taskInfo).toMatchObject({destination: 'DRIVE', filenamePrefix: 'field-plots'})
        expect(image.driveFolder).toBe(taskInfo.outputPath)
        expect(image.driveFolder).toMatch(new RegExp(`^${MASKING.title}_\\d{4}-\\d{2}-\\d{2}_\\d{2}:\\d{2}:\\d{2}\\.\\d{3}$`))
    })

    describe('from a CCDC Slice', () => {
        const slice = {
            id: 'slice-1', type: 'CCDC_SLICE', title: 'A slice',
            model: {
                source: {type: 'RECIPE_REF', id: CCDC.id},
                date: {dateType: 'SINGLE', date: '2020-01-01'},
                options: {gapStrategy: 'MASK', harmonics: 3}
            },
            ui: {retrieve: {destination: 'DRIVE', baseBands: ['ndvi'], bandTypes: ['value'], segmentBands: []}}
        }
        const openSlice = () => {
            observed.answer = ({recipe}) => ccdcOutputBands(ccdcMeasures({model: recipe.model}))
            return open({recipes: [slice, CCDC], id: slice.id, Panel: SliceRetrieve, observation: null})
        }

        it('offers a filename prefix for Drive, the slice\'s name until changed', async () => {
            await openSlice()

            expect(filenamePrefix()?.value).toBe(slice.title)
        })

        it('sends a prefix entered for Drive to the export', async () => {
            await openSlice()

            await enterFilenamePrefix('slice-plots')
            await click('process.ccdcSlice.panel.retrieve.apply')

            expect(delivery.tasks[0].params.image.filenamePrefix).toBe('slice-plots')
        })

        it('keeps a prefix entered for Drive through a switch to Workspace, whose export it does not name', async () => {
            await openSlice()
            await enterFilenamePrefix('slice-plots')

            await click('process.retrieve.form.destination.SEPAL')
            await click('process.ccdcSlice.panel.retrieve.apply')

            expect(delivery.tasks[0].operation).toBe('image.SEPAL')
            expect(delivery.tasks[0].params.image).not.toHaveProperty('filenamePrefix')
            expect(store.getState().process.loadedRecipes[slice.id].ui.retrieve.filenamePrefix).toBe('slice-plots')
        })
    })
})

const CCDC = {
    id: 'ccdc-1',
    type: 'CCDC',
    model: {
        dates: {startDate: '2000-01-01', endDate: '2020-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, breakpointBands: ['ndvi']},
        options: {corrections: ['SR']},
        ccdcOptions: {dateFormat: 1}
    }
}

const MASKED_CCDC = {
    id: 'masked-ccdc-1',
    type: 'MASKING',
    title: 'Masked segments',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: CCDC.id},
        imageMask: {type: 'RECIPE_REF', id: CCDC.id}
    },
    ui: {}
}

const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100},
        compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}
    }
}

const MASKING = {
    id: 'masked-1',
    type: 'MASKING',
    title: 'Masked mosaic',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: MOSAIC.id},
        imageMask: {type: 'RECIPE_REF', id: MOSAIC.id}
    },
    ui: {}
}

const ASSET_RECIPE = {
    id: 'asset-1',
    type: 'ASSET_MOSAIC',
    model: {
        assetDetails: {assetId: 'users/x/collection', type: 'ImageCollection'},
        dates: {type: 'DATE_RANGE', fromDate: '2021-01-01', toDate: '2022-01-01'},
        composite: {type: 'MOSAIC'}
    }
}

const MASKED_ASSET = {
    id: 'masked-asset-1',
    type: 'MASKING',
    title: 'Masked asset',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: ASSET_RECIPE.id},
        imageMask: {type: 'RECIPE_REF', id: ASSET_RECIPE.id}
    },
    ui: {}
}

// The imagery a model is fit to, described from its configuration without reading Earth Engine.
const MODEL_IMAGERY = {imageId: 'image-1', type: 'RECIPE_REF', id: MOSAIC.id}

const REGRESSION = {
    id: 'regression-1',
    type: 'REGRESSION',
    model: {
        inputImagery: {images: [MODEL_IMAGERY]},
        trainingData: {dataSets: [{type: 'EE_TABLE', referenceData: [{x: 0.5, y: 0.5, value: 112.4}]}]}
    }
}

const CLUSTERS = {
    id: 'clusters-1',
    type: 'UNSUPERVISED_CLASSIFICATION',
    model: {
        inputImagery: {images: [MODEL_IMAGERY]},
        clusterer: {type: 'KMEANS', numberOfClusters: 5}
    }
}

const INDEX_CHANGE = {
    id: 'index-change-1',
    type: 'INDEX_CHANGE',
    model: {
        dates: {fromDate: '2020-01-01', toDate: '2021-01-01'},
        fromImage: {type: 'RECIPE_REF', id: MOSAIC.id, band: 'ndvi'},
        toImage: {type: 'RECIPE_REF', id: MOSAIC.id, band: 'ndvi'},
        legend: {entries: [{value: 1, booleanOperator: 'and', constraints: [{image: 'this-recipe', band: 'difference', operator: '>', value: 0}]}]},
        options: {minConfidence: 2.5}
    }
}

const CLASSES = [{value: 1, label: 'Forest'}, {value: 2, label: 'Other'}]

const CLASSIFICATION = {
    id: 'classification-1',
    type: 'CLASSIFICATION',
    model: {
        inputImagery: {images: [MODEL_IMAGERY]},
        legend: {entries: CLASSES},
        trainingData: {dataSets: [{type: 'SAMPLE_CLASSIFICATION', referenceData: [{x: 0.5, y: 0.5, class: 1}, {x: 1.5, y: 0.5, class: 2}]}]},
        classifier: {type: 'RANDOM_FOREST'}
    }
}

const CLASS_CHANGE = {
    id: 'class-change-1',
    type: 'CLASS_CHANGE',
    model: {
        dates: {fromDate: '2020-01-01', toDate: '2021-01-01'},
        fromImage: {type: 'RECIPE_REF', id: CLASSIFICATION.id, band: 'class', bands: {class: {values: [1, 2]}}, legendEntries: CLASSES},
        toImage: {type: 'RECIPE_REF', id: CLASSIFICATION.id, band: 'class', bands: {class: {values: [1, 2]}}, legendEntries: CLASSES},
        options: {minConfidence: 0}
    }
}

// Over imagery described from its configuration: running it builds that imagery, which is judged without Earth Engine.
const REMAPPING = {
    id: 'remapping-1',
    type: 'REMAPPING',
    model: {
        inputImagery: {images: [MODEL_IMAGERY]},
        legend: {entries: [{value: 1, booleanOperator: 'and', constraints: []}]}
    }
}

const AOI = {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [1, 0]]}

const PHENOLOGY = {
    id: 'phenology-1',
    type: 'PHENOLOGY',
    model: {
        aoi: AOI,
        dates: {fromYear: 2022, toYear: 2022},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, band: 'evi'},
        options: {corrections: ['SR']}
    }
}

const PYEO_ALERTS = {
    id: 'pyeo-alerts-1',
    type: 'PYEO_ALERTS',
    model: {
        aoi: AOI,
        dates: {monitoringStart: '2023-01-01', monitoringEnd: '2024-01-01'},
        sources: {classification: CLASSIFICATION.id, dataSets: {SENTINEL_2: ['SENTINEL_2']}, changeFromClasses: [1], changeToClasses: [2]}
    }
}

const LANDTRENDR = {
    id: 'landtrendr-1',
    type: 'LANDTRENDR',
    model: {
        aoi: AOI,
        dates: {startYear: 2000, endYear: 2024},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'},
        options: {corrections: ['SR']},
        landTrendrOptions: {changeDirection: 'LOSS'}
    }
}

// Monitoring and continuing from assets, so that nothing it reads has to be loaded or observed.
const BAYTS_ALERTS = {
    id: 'bayts-alerts-1',
    type: 'BAYTS_ALERTS',
    model: {
        reference: {type: 'ASSET', id: 'users/x/bayts-historical'},
        date: {monitoringEnd: '2024-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months'},
        options: {orbits: ['ASCENDING', 'DESCENDING']},
        baytsAlertsOptions: {previousAlertsAsset: {type: 'ASSET', id: 'users/x/previous-alerts'}}
    }
}

// Drawn on the map, so that nothing either reads has to be loaded or observed.
const radarMosaic = (id, dates) => ({
    id,
    type: 'RADAR_MOSAIC',
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [1, 0]]},
        dates,
        options: {orbits: ['ASCENDING', 'DESCENDING']}
    }
})

const RADAR_POINT_IN_TIME = radarMosaic('radar-point-in-time', {targetDate: '2024-06-01'})
const RADAR_TIME_SCAN = radarMosaic('radar-time-scan', {fromDate: '2024-01-01', toDate: '2025-01-01'})

// Monitoring a segments asset, so that nothing it reads has to be loaded or observed.
const CHANGE_ALERTS = {
    id: 'change-alerts-1',
    type: 'CHANGE_ALERTS',
    model: {
        reference: {type: 'ASSET', id: 'users/x/segments'},
        date: {
            monitoringEnd: '2024-01-01',
            monitoringDuration: 2,
            monitoringDurationUnit: 'months',
            calibrationDuration: 3,
            calibrationDurationUnit: 'months'
        },
        sources: {band: 'ndvi', dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_8']}},
        options: {corrections: ['SR']},
        changeAlertsOptions: {}
    }
}

// The reference segments asset as Earth Engine describes it - its bands, beside the properties recording the
// representation its dates are in; any other read is unanswered.
const REFERENCE_BANDS_READ = {asset: 'users/x/segments', includeDataTypes: true, includeProperties: true}

const referenceSegmentBands = request => request.asset === REFERENCE_BANDS_READ.asset
    ? bandsAnswer({
        bands: [{name: 'tStart', arrayDimensions: 1}, {name: 'tEnd', arrayDimensions: 1}, {name: 'ndvi_coefs', arrayDimensions: 2}, {name: 'ndvi_rmse', arrayDimensions: 1}],
        properties: {dateFormat: 1}
    })(request)
    : null

const maskingOver = source => ({
    id: `masked-${source.id}`,
    type: 'MASKING',
    title: 'Masked',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: source.id},
        imageMask: {type: 'RECIPE_REF', id: source.id}
    },
    ui: {}
})

let root
let store
let runtime

const CCDC_SOURCES = 'process.ccdc.panel.sources.button'

// The panel opens on a loading view held for a minimum, so a scenario about anything else waits that out
// before looking. A scenario about the view itself mounts and advances the clock itself.
const open = async (args = {}) => {
    await mountPanel(args)
    await advanceBy(PAST_MINIMUM_MS)
}

const mountPanel = async ({recipes = [MASKING, MOSAIC], id = MASKING.id, Panel = Retrieve, observation = maskingObservation, googleAccount = true, folders = []} = {}) => {
    const [, ...sources] = recipes
    listed.recipes = sources.map(({id, type}) => ({id, name: id, type}))
    store = createStore(
        (state = {
            dimensions: {width: 1024, height: 768},
            user: {currentUser: googleAccount ? {googleTokens: {}} : {}},
            process: {
                loadedRecipes: Object.fromEntries(recipes.map(recipe => [recipe.id, recipe])),
                recipes: sources.map(({id, type}) => ({id, name: id, type})),
                folders,
                tabs: []
            }
        }, action) => action.reduce ? action.reduce(state) : state
    )
    installStore(store)
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <PortalContainer/>
            <PortalContainer id='test-portal'/>
            <PortalContext id='test-portal'>
                <EventShield>
                    <SourceRuntimeProvider>
                        <RuntimeProbe/>
                        <PanelRecipe id={id}>
                            {observation && <SourceEvidenceSync observation={observation}/>}
                            <Panel/>
                        </PanelRecipe>
                    </SourceRuntimeProvider>
                </EventShield>
            </PortalContext>
        </Provider>
    ))
    await openPanel(id, 'retrieve')
}

// The panel closes itself, as it does when its action is withdrawn.
const panelOpen = () => document.querySelector('form') !== null

const eventNames = () => delivery.events.map(({event}) => event)

const BARE_TYPES = [
    'CCDC_SLICE', 'MOSAIC', 'ASSET_MOSAIC', 'REGRESSION', 'UNSUPERVISED_CLASSIFICATION', 'INDEX_CHANGE', 'CLASSIFICATION',
    'CLASS_CHANGE', 'REMAPPING', 'PHENOLOGY', 'PYEO_ALERTS', 'LANDTRENDR', 'BAYTS_ALERTS', 'RADAR_MOSAIC', 'CHANGE_ALERTS'
]

const RuntimeProbe = withSourceRuntime()(({sourceRuntime}) => {
    runtime = sourceRuntime
    return null
})

// Why the recipe's Retrieve action is held, as its toolbar button says: the gate it is withdrawn or waits for.
const retrieveGate = id => retrieveAvailability({
    state: store.getState(),
    recipe: store.getState().process.loadedRecipes[id],
    evidenceOwnerOf: recipeId => runtime.evidenceOwnerOf(recipeId),
    heldFor: key => runtime.heldFor(key),
    now: Date.now()
}).gate

const buttons = () => [...document.querySelectorAll('button')]

const click = label => act(async () => {
    const button = buttons().find(button => button.textContent === label)
    expect(button, `no button labelled ${label}`).toBeDefined()
    button.click()
})

const filenamePrefix = () => document.querySelector('[data-label="process.retrieve.form.filenamePrefix.label"] input')

const enterFilenamePrefix = text => act(async () => {
    const input = filenamePrefix()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
})

const offers = label => buttons().some(button => button.textContent === label)

const shown = () => document.body.textContent

// The panel reads the recipe out of the store, so replacing the record is what a user editing the recipe
// does - and what changes the basis the panel resolves.
const editRecipe = (id, update) => act(async () => store.dispatch(editAction(id, update)))

const editAction = (id, update) => ({
    type: 'EDIT_RECIPE',
    reduce: state => ({
        ...state,
        process: {
            ...state.process,
            loadedRecipes: {
                ...state.process.loadedRecipes,
                [id]: {...state.process.loadedRecipes[id], ...update}
            }
        }
    })
})

// The Earth Engine credentials replaced, as signing in again replaces them.
const replaceCredentials = () => act(async () => store.dispatch(credentialsAction()))

const credentialsAction = () => ({
    type: 'REPLACE_CREDENTIALS',
    reduce: state => ({
        ...state,
        user: {...state.user, currentUser: {...state.user.currentUser, googleTokens: {accessTokenExpiryDate: Date.now()}}}
    })
})

const withListing = recipeListing => ({
    type: 'SET_LISTING_EVIDENCE',
    reduce: state => ({...state, process: {...state.process, recipeListing}})
})

const onOptionsSaved = (id, change) => {
    const current = () => store.getState().process.loadedRecipes[id].ui.retrieve
    const previous = current()
    const unsubscribe = store.subscribe(() => {
        if (current() !== previous) {
            unsubscribe()
            change()
        }
    })
    return unsubscribe
}

// A transient view change, leaving everything the panel resolves - and the evidence the sync component holds -
// exactly as it was.
const editUi = (id, update) => editRecipe(id, {
    ui: {...store.getState().process.loadedRecipes[id].ui, ...update}
})

const advanceBy = ms => act(async () => vi.advanceTimersByTime(ms))

// One outstanding answer, replayed: every request for it waits, and the panel restarting its resolution -
// which the evidence lifecycle causes by publishing what it observed - asks the same question again.
const answering = () => {
    const pending = new ReplaySubject(1)
    observed.answer = () => pending
    return {
        arrive: bandNames => act(async () => {
            pending.next(bandNames)
            pending.complete()
        }),
        fail: () => act(async () => pending.error(new Error('Earth Engine is unreachable')))
    }
}

// Only the panel's own minimum-duration timer is suspended; faking more than the two calls it makes would put
// React's scheduling under test control too.
beforeEach(() => vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}))

afterEach(disposeInstalledSessions)

afterEach(() => {
    act(() => root?.unmount())
    vi.useRealTimers()
    document.body.innerHTML = ''
    geeReads.length = 0
    observed.answer = null
    store = null
    runtime = null
})
