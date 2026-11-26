import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'

import {setLanguage, TranslationProvider} from '~/translate'

import {bandPresentation, mapProducts} from '../ccdc/bands'
import {buildMapDependencyGraph} from './mapDependencyGraph'
import {layerProduct, outputLoading, readRecipeOutput} from './recipeOutput'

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
