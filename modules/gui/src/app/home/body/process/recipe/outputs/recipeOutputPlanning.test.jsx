import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'

import {setLanguage, TranslationProvider} from '~/translate'

import {bandPresentation, mapProducts} from '../ccdc/bands'
import {bandPresentation as classificationBandPresentation} from '../classification/bands'
import {getPreSetVisualizations} from '../classification/visualizations'
import {readSourceRequirements} from '../requirements/sourceRequirements'
import {readRetrieveOutput} from '../retrieve/retrieveOutput'
import {buildMapDependencyGraph} from './mapDependencyGraph'
import {displayTypes, IMAGE_OUTPUT, layerProduct, outputLoading, readPhysicalOutputOf, readRecipeOutput} from './recipeOutput'
import {renderableVisualizations} from './visualizationMatching'

it('assesses Classification without labels and decorates the same session and retained bands', () => {
    const present = vi.fn(classificationBandPresentation)
    const type = {bandPresentation: present}
    const {recipe, imagery} = classificationQuestion()
    const loadedRecipes = {[recipe.id]: recipe, [imagery.id]: imagery}
    const now = 1000
    const question = {
        recipe, product: {name: IMAGE_OUTPUT}, recipeTypeOf: () => type,
        graph: buildMapDependencyGraph({recipe, loadedRecipes})
    }
    const assessment = {
        state: {process: {loadedRecipes, recipeListing: {checkedAt: now}}},
        recipeTypeOf: question.recipeTypeOf, heldFor: () => null, now
    }

    const {output: session} = readRetrieveOutput({...assessment, recipeId: recipe.id})
    expect(session).toMatchObject({status: 'READY', readiness: {status: 'READY'}, acquisition: null})
    expect(readSourceRequirements({...assessment, recipe})).toEqual([])

    const incompleteGraph = buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}})
    const retainedQuestion = {...question, graph: incompleteGraph, heldFor: () => session}
    const retained = readPhysicalOutputOf(retainedQuestion, type)
    expect(retained.acquisition.kind).toBe('DESCRIBE')
    expect(retained.bands).toEqual(session.bands)
    expect(present).not.toHaveBeenCalled()

    const root = createRoot(document.createElement('div'))
    setLanguage('en')
    try {
        act(() => root.render(<TranslationProvider/>))
        for (const [read, physical] of [[question, session], [retainedQuestion, retained]]) {
            const displayed = readRecipeOutput(read)
            const {presentation, availableBands, ...answer} = displayed
            expect(answer).toEqual(physical)
            expect(presentation.probability_10.label).toBe('Forest {survey} %')
            expect(displayTypes(displayed)).toEqual({
                class: {precision: 'int', min: 2, max: 10},
                class_probability: {precision: 'int', min: 0, max: 100},
                regression: {precision: 'float', min: 2, max: 10},
                probability_2: {precision: 'int', min: 0, max: 100},
                probability_10: {precision: 'int', min: 0, max: 100}
            })
            expect(renderableVisualizations(getPreSetVisualizations(recipe), availableBands).map(({bands}) => bands[0]))
                .toEqual(['class', 'regression', 'class_probability', 'probability_2', 'probability_10'])
        }
    } finally {
        act(() => root.unmount())
    }
})

it('plans a CCDC count layer before translations are available and shares its decision with display reads', () => {
    const present = vi.fn(bandPresentation)
    const type = {mapProducts, bandPresentation: present}
    const planFirst = countQuestion('plan-first', type)

    const plan = outputLoading(planFirst.watch)

    expect(plan).toMatchObject({
        acquisition: {kind: 'DEPENDENCIES', key: {kind: 'DEPENDENCIES', content: [planFirst.read.recipe]}},
        records: [planFirst.read.recipe]
    })
    expect(present).not.toHaveBeenCalled()

    const displayFirst = countQuestion('display-first', type)
    const root = createRoot(document.createElement('div'))
    setLanguage('en')
    try {
        act(() => root.render(<TranslationProvider/>))

        const afterPlanning = readRecipeOutput(planFirst.read)
        const beforePlanning = readRecipeOutput(displayFirst.read)

        for (const read of [afterPlanning, beforePlanning]) {
            expect(read.availableBands.count).toEqual({
                label: 'Count', display: {precision: 'int'}, dataType: {arrayDimensions: 0}
            })
        }
        expect(afterPlanning.acquisition).toEqual(plan.acquisition)

        present.mockClear()
        expect(outputLoading(displayFirst.watch).acquisition).toEqual(beforePlanning.acquisition)
        expect(present).not.toHaveBeenCalled()
    } finally {
        act(() => root.unmount())
    }
})

function countQuestion(id, type) {
    const recipe = {id, type: 'CCDC', model: {aoi: {type: 'RECIPE', id: 'unloaded-aoi'}}}
    const catalogue = {[id]: recipe}
    const recipeTypeOf = () => type
    const product = layerProduct(recipe, {}, recipeTypeOf)
    return {
        watch: {recipeId: id, product, catalogue, recipeTypeOf},
        read: {recipe, product, graph: buildMapDependencyGraph({recipe, loadedRecipes: catalogue}), recipeTypeOf}
    }
}

function classificationQuestion() {
    const imagery = {id: 'covariates', type: 'MOSAIC', model: {
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100},
        compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}
    }}
    const recipe = {id: 'classes', type: 'CLASSIFICATION', model: {
        inputImagery: {images: [{imageId: 'input', type: 'RECIPE_REF', id: imagery.id}]},
        legend: {entries: [
            {value: 2, label: 'Water', color: '#0000ff'},
            {value: 10, label: 'Forest {survey}', color: '#006600'}
        ]},
        classifier: {type: 'RANDOM_FOREST'},
        trainingData: {dataSets: [{type: 'COLLECTED', referenceData: [
            {x: 0.5, y: 0.5, class: 2}, {x: 1.5, y: 0.5, class: 10}
        ]}]}
    }}
    return {recipe, imagery}
}
