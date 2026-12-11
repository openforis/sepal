import {describe, expect, it} from 'vitest'

import {inputEdit} from '~/app/home/body/process/inputEdit'
import {bandMathInputReferences} from '~/app/home/body/process/recipe/bandMath/inputReferences'
import {remappingInputReferences} from '~/app/home/body/process/recipe/remapping/inputReferences'

// An input applied or removed, with the policy of the type holding it (`inputReferences`) or none.

describe('an input edit of a recipe whose type has no references to follow', () => {
    it('adds an applied input', () => {
        const {recipe} = inputEdit(holding([DUP_A, SOLO]), apply(NEW))

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/a', 'solo:users/x/solo', 'new:users/x/new'])
    })

    it('replaces the applied input of an imageId', () => {
        const {recipe} = inputEdit(holding([DUP_A, SOLO]), apply(DUP_C))

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/c', 'solo:users/x/solo'])
    })

    it('removes an input', () => {
        const {recipe} = inputEdit(holding([DUP_A, SOLO]), remove('dup'))

        expect(sourcesOf(recipe)).toEqual(['solo:users/x/solo'])
    })

    it('leaves a removal of an imageId it does not hold as it was', () => {
        const {recipe} = inputEdit(holding([DUP_A, SOLO]), remove('missing'))

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/a', 'solo:users/x/solo'])
    })
})

// A legacy recipe may hold inputs sharing an imageId, which a form never creates. Each type edited them as it always did:
// what was recorded of them before the edit became pure is pinned.
describe('inputs sharing an imageId', () => {
    it('are all removed from Band Math, whose references reconcile against that list', () => {
        const {recipe} = inputEdit(duplicates('BAND_MATH'), remove('dup'), bandMathInputReferences)

        expect(sourcesOf(recipe)).toEqual(['solo:users/x/solo', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
        expect(usedBandsOf(recipe)).toEqual([['dup', undefined]])
    })

    it('are all replaced in Band Math by the input applied', () => {
        const {recipe} = inputEdit(duplicates('BAND_MATH'), apply(DUP_C), bandMathInputReferences)

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/c', 'solo:users/x/solo', 'dup:users/x/c', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
        expect(usedBandsOf(recipe)).toEqual([['dup', undefined]])
    })

    it('are removed from Remapping one at a time, its references reconciling against all of them removed', () => {
        const {recipe} = inputEdit(duplicates('REMAPPING'), remove('dup'), remappingInputReferences)

        expect(sourcesOf(recipe)).toEqual(['solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', undefined], ['twin', 'ASSET:users/x/b']])
    })

    it('are replaced in Remapping one at a time, its references reconciling against all of them replaced', () => {
        const {recipe} = inputEdit(duplicates('REMAPPING'), apply(DUP_C), remappingInputReferences)

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/c', 'solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', undefined], ['twin', 'ASSET:users/x/b']])
    })

    it('are removed from any other type one at a time, its references left as they were', () => {
        const {recipe} = inputEdit(duplicates('STACK'), remove('dup'))

        expect(sourcesOf(recipe)).toEqual(['solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
    })

    it('are replaced in any other type one at a time', () => {
        const {recipe} = inputEdit(duplicates('STACK'), apply(DUP_C))

        expect(sourcesOf(recipe)).toEqual(['dup:users/x/c', 'solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
        expect(constraintsOf(recipe)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
    })
})

const remove = imageId => ({type: 'REMOVE', imageId})
const apply = image => ({type: 'APPLY', image})

const DUP = {imageId: 'dup', name: 'i1', type: 'ASSET', includedBands: [{id: 'red', name: 'red', band: 'red'}]}
const DUP_A = {...DUP, id: 'users/x/a'}
const DUP_B = {...DUP, id: 'users/x/b'}
const DUP_C = {...DUP, id: 'users/x/c'}
const SOLO = {...DUP, imageId: 'solo', name: 'i2', id: 'users/x/solo'}
// Shares the source of the second input of the shared imageId, so that source is unambiguous only once both are edited.
const TWIN = {...DUP, imageId: 'twin', name: 'i4', id: 'users/x/b'}
const NEW = {...DUP, imageId: 'new', name: 'i3', id: 'users/x/new'}

const holding = images => ({id: 'r', type: 'STACK', model: {inputImagery: {images}}})

const duplicates = type => ({id: 'r', type, model: {
    inputImagery: {images: [DUP_A, SOLO, DUP_B, TWIN]},
    calculations: {calculations: [{imageId: 'calc', name: 'c', type: 'EXPRESSION', expression: 'i1.red',
        usedBands: [{imageId: 'dup', imageName: 'i1', name: 'red', id: 'red'}], includedBands: []}]},
    outputBands: {outputImages: []},
    legend: {entries: [{id: 'e1', label: 'e', value: 1, color: '#000000', booleanOperator: 'and',
        constraints: [{id: 'c1', image: 'dup', band: 'red', operator: '>', value: 1, imageSource: 'ASSET:users/x/a'},
            {id: 'c2', image: 'twin', band: 'red', operator: '>', value: 1}]}]}
}})

const sourcesOf = recipe => recipe.model.inputImagery.images.map(({imageId, id}) => `${imageId}:${id}`)
const constraintsOf = recipe => recipe.model.legend.entries[0].constraints.map(({image, imageSource}) => [image, imageSource])
const usedBandsOf = recipe => recipe.model.calculations.calculations[0].usedBands.map(({imageId, imageSource}) => [imageId, imageSource])
