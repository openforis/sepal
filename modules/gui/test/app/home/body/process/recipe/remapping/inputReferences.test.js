import {describe, expect, it} from 'vitest'

import {readImageOutput} from '#sepal/recipe/output/readImageOutput'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import {inputEdit} from '~/app/home/body/process/inputEdit'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {remappingInputReferences} from '~/app/home/body/process/recipe/remapping/inputReferences'

const SOURCE = 'users/x/radar'
const OTHER = 'users/x/other'
const SOURCE_KEY = 'ASSET:users/x/radar'
const RULE = {id: 'radar-rule', image: 'removed', band: 'VV_med', operator: '<', value: -7}

describe('Remapping constraints after editing an input', () => {
    it('reconnects to the same asset and stays blocked until the saved band is included', () => {
        const saved = recipe([input('removed')])
        const withoutInput = remove(saved, 'removed')
        const withoutBand = apply(withoutInput, input('new', {band: 'VH_med'}))
        const repaired = apply(withoutBand, input('new'))

        expect(constraints(withoutInput)).toEqual([{...RULE, imageSource: SOURCE_KEY}])
        expect(readinessOf(withoutInput)).toMatchObject({
            status: 'NOT_READY', findings: [{code: 'MISSING_CONSTRAINT_INPUT'}]
        })
        expect(constraints(withoutBand)).toEqual([{...RULE, image: 'new', imageSource: SOURCE_KEY}])
        expect(readinessOf(withoutBand)).toMatchObject({
            status: 'NOT_READY', findings: [{code: 'CONSTRAINT_BAND_NOT_INCLUDED'}]
        })
        expect(constraints(repaired)).toEqual(constraints(withoutBand))
        expect(readinessOf(repaired)).toMatchObject({status: 'READY', findings: []})
    })

    it('reconnects a recipe reference and preserves every constraint setting', () => {
        const rules = [
            {...RULE, band: 'class'},
            {...RULE, id: 'classes', band: 'class', operator: 'class', selectedClasses: [1, 4]},
            {...RULE, id: 'range', band: 'class', operator: 'range', from: -7, to: 2, fromInclusive: false,
                toInclusive: true, bit: true, fromBit: 1, toBit: 3, extension: {keep: true}}
        ]
        const source = {type: 'RECIPE_REF', band: 'class'}
        const saved = recipe([input('removed', source)], rules)

        const removed = remove(saved, 'removed')
        const repaired = apply(removed, input('new', source))

        expect(constraints(removed)).toEqual(rules.map(rule => ({...rule, imageSource: 'RECIPE_REF:users/x/radar'})))
        expect(constraints(repaired)).toEqual(rules.map(rule => ({...rule, image: 'new', imageSource: 'RECIPE_REF:users/x/radar'})))
    })

    it('uses the last applied source identity, including its type, when an input is restored', () => {
        const saved = recipe([input('removed')], [{...RULE, imageSource: SOURCE_KEY}])
        const changed = apply(saved, input('removed', {id: OTHER}))
        const removed = remove(changed, 'removed')
        const wrongId = apply(removed, input('new'))
        const wrongType = apply(wrongId, input('new', {id: OTHER, type: 'RECIPE_REF'}))
        const repaired = apply(wrongType, input('new', {id: OTHER}))
        const updatedRule = {...RULE, imageSource: 'ASSET:users/x/other'}

        expect(constraints(changed)).toEqual([updatedRule])
        expect(constraints(wrongId)).toEqual([updatedRule])
        expect(constraints(wrongType)).toEqual([updatedRule])
        expect(constraints(repaired)).toEqual([{...updatedRule, image: 'new'}])
    })

    it.each([
        ['no retained source', RULE, RULE],
        ['a malformed retained source', {...RULE, imageSource: {type: 'ASSET', id: SOURCE}}, RULE],
        ['a malformed input ID', {...RULE, image: null, imageSource: SOURCE_KEY}, {...RULE, image: null, imageSource: SOURCE_KEY}]
    ])('leaves a legacy orphan with %s unresolved', (_name, orphan, expected) => {
        const saved = recipe([], [orphan])

        const edited = apply(saved, input('new'))

        expect(constraints(edited)).toEqual([expected])
        expect(readinessOf(edited)).toMatchObject({
            status: 'NOT_READY', findings: [{code: 'MISSING_CONSTRAINT_INPUT'}]
        })
    })

    it('does not retarget a removed input to another input holding its source', () => {
        const saved = recipe([input('removed'), input('remaining')])

        const edited = remove(saved, 'removed')

        expect(constraints(edited)).toEqual([RULE])
    })

    it('does not choose between two inputs holding a retained source', () => {
        const orphan = {...RULE, imageSource: SOURCE_KEY}
        const saved = recipe([input('candidate-1'), input('candidate-2')], [orphan])

        const edited = apply(saved, input('new', {id: OTHER}))

        expect(constraints(edited)).toEqual([orphan])
    })
})

const input = (imageId, {id = SOURCE, type = 'ASSET', band = 'VV_med'} = {}) => ({
    imageId, type, id, includedBands: [{id: 'band-' + imageId, band}]
})
const recipe = (inputs, rules = [RULE]) => ({
    id: 'remapping', type: 'REMAPPING', model: {
        inputImagery: {images: [input('other', {id: 'users/x/optical', band: 'nbr'}), ...inputs]},
        legend: {entries: [
            {id: 'other', color: '#000000', value: 1, label: 'Other', constraints: []},
            {id: 'target', color: '#ffffff', value: 2, label: 'Target', constraints: rules}
        ]}
    }
})
const edit = (recipe, change) => inputEdit(recipe, change, remappingInputReferences).recipe
const apply = (recipe, image) => edit(recipe, {type: 'APPLY', image})
const remove = (recipe, imageId) => edit(recipe, {type: 'REMOVE', imageId})
const constraints = recipe => recipe.model.legend.entries.find(entry => entry.id === 'target').constraints
const readinessOf = recipe => readImageOutput({
    graph: buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}}),
    declarationFor: ({type}) => recipeType(type)?.imageOutput,
    readinessFor: ({type}) => recipeType(type),
    observationFor: ({type, id}) => type === 'ASSET' ? {
        bands: (id === SOURCE ? ['VV_med', 'VH_med'] : ['nbr']).map(name => ({name, dataType: {arrayDimensions: 0}})),
        evidence: []
    } : undefined
}).readiness
