import {describe, expect, it} from 'vitest'

import {calculationBands} from '~/app/home/body/process/recipe/bandMath/calculationBands'

describe('the bands of an EXPRESSION calculation', () => {
    const renamed = (names, {regex = '(.*)', bandRename = 'x'} = {}) => calculationBands({
        section: 'EXPRESSION', bandRenameStrategy: 'REGEX', regex, bandRename,
        includedBands: names.map(name => ({id: `${name}-id`, name}))
    })

    it('are named apart however many are renamed alike', () => {
        expect(renamed(['a', 'b', 'c', 'd']).map(({name}) => name)).toEqual(['x', 'x_1', 'x_2', 'x_3'])
    })

    it('are named apart from a suffixed name already among them, later or earlier', () => {
        expect(renamed(['red', 'nir', 'x_1'], {regex: '^(red|nir)$'}).map(({name}) => name)).toEqual(['x', 'x_2', 'x_1'])
        expect(renamed(['x_1', 'red', 'nir'], {regex: '^(red|nir)$'}).map(({name}) => name)).toEqual(['x_1', 'x', 'x_2'])
    })

    it('are named apart beside a suffix too large for a number to count exactly', () => {
        expect(renamed(['x_9007199254740992', 'red', 'nir'], {regex: '^(red|nir)$'}).map(({name}) => name))
            .toEqual(['x_9007199254740992', 'x', 'x_9007199254740993'])
    })

    it('keep names already apart, and every band its identity', () => {
        const bands = renamed(['red', 'nir'], {bandRename: '$1_x'})

        expect(bands.map(({id, name}) => [id, name])).toEqual([['red-id', 'red_x'], ['nir-id', 'nir_x']])
    })
})

describe('the band of a new FUNCTION calculation', () => {
    it('has an identity of its own', () => {
        const values = {section: 'FUNCTION', imageId: 'calc-2', name: 'c2', includedBands: '', defaultBandName: 'min'}

        const [first] = calculationBands(values)
        const [second] = calculationBands(values)

        expect(first.id).toEqual(expect.any(String))
        expect(second.id).not.toBe(first.id)
    })
})
