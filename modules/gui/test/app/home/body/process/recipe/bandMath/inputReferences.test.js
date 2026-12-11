import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {readImageOutput} from '#sepal/recipe/output/readImageOutput'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import {inputEdit} from '~/app/home/body/process/inputEdit'
import {bandMathDerivations} from '~/app/home/body/process/recipe/bandMath/derivations'
import {bandMathInputReferences, restoredInputName} from '~/app/home/body/process/recipe/bandMath/inputReferences'
import {committedRecipe} from '~/app/home/body/process/recipe/editing/derivedResult'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {addRecipeType} from '~/app/home/body/process/recipeTypeRegistry'

// How Band Math's calculations follow an input removed and another applied, as the recipe each edit leaves, each
// committed as a commit derives it (derivedResult.js).
let release
beforeEach(() => {
    release = addRecipeType({id: 'BAND_MATH', imageSource: true, derivedResults: bandMathDerivations})
})
afterEach(() => release())

describe.each(['ASSET', 'RECIPE_REF'])('removing a %s input and applying it again', type => {
    it('reconnects every reference to the input applied, and keeps what is calculated from them', () => {
        const saved = fixture(type)

        const removed = edited(saved, remove('old-input'))
        const applied = edited(removed, apply(input('new-input', 'i1', type, SOURCE)))

        expect(calculationsOf(removed).map(({imageId}) => imageId)).toEqual(['expression', 'reducer'])
        expect(calculationsOf(removed)[1].usedBands[0].imageId).toBe('old-input')
        expect(calculationsOf(applied)[0].expression).toBe('i1.red * 2')
        expect(calculationsOf(applied)[1]).toMatchObject({reducer: 'mean', dataType: 'float', bandName: 'mean',
            usedBands: [{imageId: 'new-input', imageName: 'i1', name: 'red'}]})
        expect(calculationsOf(applied)[0].usedBands[0].imageId).toBe('new-input')
        expect(applied.model.outputBands).toEqual(saved.model.outputBands)
    })

    it('has the input band the id the references use', () => {
        const removed = edited(fixture(type), remove('old-input'))

        const applied = edited(removed, apply(input('new-input', 'i1', type, SOURCE, [band('fresh-red', 'red')])))

        expect(imagesOf(applied).at(-1).includedBands.map(({id}) => id)).toEqual(['red-id'])
    })

    it('suggests the name the references were made with', () => {
        const removed = edited(fixture(type), remove('old-input'))

        const suggested = restoredInputName(input('new-input', 'i3', type, SOURCE), imagesOf(removed), calculationsOf(removed))

        expect(suggested).toBe('i1')
    })
})

describe('applying an input without a band the calculations use', () => {
    it('reconnects them, stays unavailable until the band is included, then is available with the outputs it had', () => {
        const saved = fixture()
        const removed = edited(saved, remove('old-input'))

        const without = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE, [band('nir-id', 'nir')])))
        const included = edited(without, apply(input('new-input', 'i1', 'ASSET', SOURCE, [band('nir-id', 'nir'), band('fresh-red', 'red')])))

        expect(calculationsOf(without)[1].usedBands).toMatchObject([{imageId: 'new-input', name: 'red'}])
        expect(readiness(without).status).toBe('NOT_READY')
        expect(readiness(without).findings.flatMap(({problems}) => problems).map(({code}) => code)).toEqual(['UNKNOWN_BAND', 'UNKNOWN_BAND'])
        expect(readiness(included).status).toBe('READY')
        expect(included.model.outputBands).toEqual(saved.model.outputBands)
    })
})

describe('applying an input that is not the one removed', () => {
    it.each([['ASSET', 'users/x/other'], ['RECIPE_REF', 'users/x/source']])('does not reconnect a different source %s:%s with the same bands', (type, source) => {
        const removed = edited(fixture(), remove('old-input'))

        const applied = edited(removed, apply(input('new-input', 'i3', type, source)))

        expect(calculationsOf(applied)[0].expression).toBe('i1.red * 2')
        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
    })

    it('does not reconnect to a name another input holds, whichever name the input is given', () => {
        const saved = fixture()
        saved.model.inputImagery.images[1] = {...saved.model.inputImagery.images[1], name: 'i1'}
        const removed = edited(saved, remove('old-input'))

        const same = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE)))
        const other = edited(removed, apply(input('new-input', 'i2', 'ASSET', SOURCE)))

        expect(restoredInputName(input('new-input', 'i2', 'ASSET', SOURCE), imagesOf(removed), calculationsOf(removed))).toBeNull()
        for (const applied of [same, other]) {
            expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
            expect(imagesOf(applied)[0]).toEqual(imagesOf(removed)[0])
        }
    })

    it('does not reconnect to a name a calculation holds', () => {
        const saved = fixture()
        saved.model.calculations.calculations[1].name = 'i1'
        const removed = edited(saved, remove('old-input'))

        const applied = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE)))

        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
        expect(calculationsOf(applied)[0].expression).toBe('i1.red * 2')
    })

    it('keeps a name it is given instead of rewriting expressions to recover', () => {
        const removed = edited(fixture(), remove('old-input'))

        const applied = edited(removed, apply(input('new-input', 'custom', 'ASSET', SOURCE)))

        expect(imagesOf(applied).at(-1).name).toBe('custom')
        expect(calculationsOf(applied)[0].expression).toBe('i1.red * 2')
        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
    })

    it('reconnects a source it was changed to, and not the one it was changed from', () => {
        const changed = edited(fixture(), apply({...input('old-input', 'i1', 'ASSET', OTHER)}))
        const removed = edited(changed, remove('old-input'))

        const former = edited(removed, apply(input('new-input', 'i3', 'ASSET', SOURCE)))
        const current = edited(removed, apply(input('new-input', 'i1', 'ASSET', OTHER)))

        expect(calculationsOf(former)[1].usedBands[0].imageId).toBe('old-input')
        expect(calculationsOf(current)[1].usedBands[0].imageId).toBe('new-input')
    })
})

describe('references that cannot tell which source they read', () => {
    it('are not reconnected once their source was ambiguous when its input was removed', () => {
        const saved = fixture()
        saved.model.inputImagery.images.unshift(input('duplicate', 'i3', 'ASSET', SOURCE))

        const removed = edited(saved, remove('old-input'), remove('duplicate'))
        const applied = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE)))

        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
    })

    it('are not reconnected when two former inputs claimed their source', () => {
        const saved = fixture()
        const former = {...saved.model.calculations.calculations[1].usedBands[0], imageId: 'former', imageName: 'i0'}
        saved.model.calculations.calculations[1].usedBands = [{...former, imageSource: `ASSET:${SOURCE}`}]

        const removed = edited(saved, remove('old-input'))
        const applied = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE)))

        expect(calculationsOf(applied)[0].usedBands[0].imageId).toBe('old-input')
        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('former')
    })

    it.each([undefined, {id: SOURCE}])('are not reconnected from absent or malformed metadata: %s', imageSource => {
        const saved = fixture()
        saved.model.inputImagery.images.shift()
        saved.model.calculations.calculations.forEach(calculation => calculation.usedBands[0].imageSource = imageSource)

        const applied = edited(saved, apply(input('new-input', 'i3', 'ASSET', SOURCE)))

        expect(imagesOf(applied).at(-1).name).toBe('i3')
        expect(calculationsOf(applied)[1].usedBands[0].imageId).toBe('old-input')
    })
})

describe('what is calculated from a removed input', () => {
    it('keeps the outputs it was removed with and an unrelated calculation, and recreates none deleted', () => {
        const saved = fixture()
        const unrelated = {imageId: 'unrelated', name: 'c3', type: 'EXPRESSION', expression: 'i2.nir + 5', dataType: 'auto',
            usedBands: [{...band('nir-id', 'nir'), imageId: 'remaining', imageName: 'i2'}],
            includedBands: [{...band('nir-id', 'nir'), imageId: 'remaining', imageName: 'i2'}]}
        saved.model.calculations.calculations.push(unrelated)
        saved.model.outputBands.outputImages.push({imageId: 'old-input', name: 'i1', outputBands: [
            {...band('red-id', 'red'), defaultOutputName: 'red', outputName: 'direct_custom'}
        ]})
        const removed = edited(saved, remove('old-input'))

        const applied = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE)))

        expect(applied.model.outputBands).toEqual(removed.model.outputBands)
        expect(applied.model.outputBands.outputImages.map(({imageId}) => imageId)).toEqual(['expression', 'reducer'])
        expect(calculationsOf(applied)[2]).toEqual(calculationsOf(removed)[2])
    })

    it('keeps the references a whole-image calculation gained before its input was removed', () => {
        const saved = fixture()
        Object.assign(saved.model.calculations.calculations[0], {expression: 'i1 * 2', bandRenameStrategy: 'PREFIX', bandRename: 's_'})
        saved.model.calculations.calculations[0].includedBands = [{...saved.model.calculations.calculations[0].includedBands[0], name: 's_red'}]
        saved.model.outputBands.outputImages[0].outputBands[0].name = 's_red'
        const gained = edited(saved, apply(input('old-input', 'i1', 'ASSET', SOURCE, [band('red-id', 'red'), band('nir-id', 'nir')])))

        const removed = edited(gained, remove('old-input'))
        const applied = edited(removed, apply(input('new-input', 'i1', 'ASSET', SOURCE, [band('fresh-red', 'red'), band('fresh-nir', 'nir')])))

        expect(calculationsOf(gained)[0].includedBands.map(({name}) => name)).toEqual(['s_red', 's_nir'])
        expect(calculationsOf(removed)[0].usedBands.map(({name}) => name)).toEqual(['red', 'nir'])
        expect(calculationsOf(applied)[0].expression).toBe('i1 * 2')
        expect(applied.model.outputBands).toEqual(gained.model.outputBands)
        expect(imagesOf(applied).at(-1).includedBands.map(({id}) => id)).toEqual(calculationsOf(applied)[0].includedBands.map(({id}) => id))
    })
})

const SOURCE = 'users/x/source'
const OTHER = 'users/x/other'

// Band Math as the shared reading judges it, the input's source holding the bands red and nir.
const readiness = recipe => readImageOutput({
    graph: buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}}),
    declarationFor: ({type}) => recipeType(type)?.imageOutput,
    readinessFor: ({type}) => recipeType(type),
    observationFor: ({type}) => ({bands: (type === 'ASSET' ? ['red', 'nir'] : ['expr', 'mean'])
        .map(name => ({name, dataType: {arrayDimensions: 0}})), evidence: []})
}).readiness

const remove = imageId => ({type: 'REMOVE', imageId})
const apply = image => ({type: 'APPLY', image})
const edited = (recipe, ...edits) => edits.reduce(
    (previous, edit) => committedRecipe(previous, inputEdit(previous, edit, bandMathInputReferences).recipe),
    recipe
)
const imagesOf = recipe => recipe.model.inputImagery.images
const calculationsOf = recipe => recipe.model.calculations.calculations

const band = (id, name) => ({id, name, type: 'continuous', legendEntries: []})
const input = (imageId, name, type, id, includedBands = [band('red-id', 'red')]) => ({imageId, name, type, id, includedBands,
    bands: Object.fromEntries(includedBands.map(({name}) => [name, {}])), visualizations: []})

const fixture = (type = 'ASSET') => {
    const red = {...band('red-id', 'red'), imageId: 'old-input', imageName: 'i1'}
    const mean = {...band('mean-id', 'mean'), imageId: 'reducer', imageName: 'c2'}
    return {id: 'math', type: 'BAND_MATH', revision: 1, model: {
        inputImagery: {images: [input('old-input', 'i1', type, SOURCE, [band('red-id', 'red')]),
            input('remaining', 'i2', 'ASSET', 'users/x/remaining', [band('nir-id', 'nir')])]},
        calculations: {calculations: [
            {imageId: 'expression', name: 'c1', type: 'EXPRESSION', expression: 'i1.red * 2', dataType: 'float',
                usedBands: [red], includedBands: [red]},
            {imageId: 'reducer', name: 'c2', type: 'FUNCTION', reducer: 'mean', dataType: 'float', bandName: 'mean',
                usedBands: [red], includedBands: [mean]}
        ]},
        outputBands: {outputImages: [
            {imageId: 'expression', name: 'c1', outputBands: [{...red, outputName: 'expr', defaultOutputName: 'red'}]},
            {imageId: 'reducer', name: 'c2', outputBands: [{...mean, outputName: 'mean', defaultOutputName: 'mean'}]}
        ]}
    }}
}
