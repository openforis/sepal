import {describe, expect, it} from 'vitest'

import {readKey, readSourceRequirements, requestGate} from '~/app/home/body/process/recipe/requirements/sourceRequirements'

const types = {}
const recipeTypeOf = type => types[type]

describe('a local requirement', () => {
    it('is checked from the recipe alone, selecting nothing', () => {
        const [read] = readsOf(recipe({items: [item('a')]}))

        expect(read).toMatchObject({local: true, acquisition: 'CHECKED', item: {id: 'a', path: ['items', {id: 'a'}]}})
        expect(read).not.toHaveProperty('selected')
    })

    it('without items is judged once, for its section', () => {
        types.SECTION = {sourceRequirements: [{
            id: 'section', section: SECTION, requirement: REQUIREMENT, localFacts: ({model}) => ({ok: model.ok}), operations: ['OUTPUT']
        }]}

        expect(readsOf({id: 'r', type: 'SECTION', model: {ok: false}}).map(({item, verdict}) => [item, verdict.status]))
            .toEqual([[null, 'UNSUPPORTED']])
    })

    it('depending on an item that was never read is not met', () => {
        const reads = readsOf(recipe({items: [item('a', {needs: ['gone']})]}))

        expect(effective(reads, 'a')).toEqual({own: 'SUPPORTED', status: 'UNSUPPORTED', unmet: [['items|gone', false]]})
    })

    it('depending on itself through another is not met', () => {
        const reads = readsOf(recipe({items: [item('a', {needs: ['b']}), item('b', {needs: ['a']})]}))

        expect(effective(reads, 'a').status).toBe('UNSUPPORTED')
        expect(effective(reads, 'b').status).toBe('UNSUPPORTED')
    })

    it('keeps its own problems apart from the item it depends on', () => {
        const reads = readsOf(recipe({items: [item('a', {ok: false}), item('b', {ok: false, needs: ['a']})]}))

        expect(effective(reads, 'b')).toEqual({own: 'UNSUPPORTED', status: 'UNSUPPORTED', unmet: [['items|a', true]]})
        expect(reads.find(read => readKey(read) === 'items|b').verdict.diagnostic).toEqual({code: 'BROKEN'})
    })

    it('met itself and depending only on met items is met', () => {
        const reads = readsOf(recipe({items: [item('a'), item('b', {needs: ['a']})]}))

        expect(effective(reads, 'b')).toEqual({own: 'SUPPORTED', status: 'SUPPORTED', unmet: []})
    })
})

describe('an operation a local requirement holds', () => {
    it('is refused, withdrawing what is drawn, while an item is unmet, even one unmet only by what it depends on', () => {
        const model = recipe({items: [item('a', {ok: false}), item('b', {needs: ['a']})], operations: ['OUTPUT']})

        expect(requestGate({state: {}, recipe: model, operation: 'OUTPUT', recipeTypeOf}))
            .toMatchObject({code: 'CONFIGURATION_UNMET', wait: false, withdraw: true, section: SECTION.label})
    })

    it('is not refused for another operation', () => {
        expect(requestGate({state: {}, recipe: recipe({items: [item('a', {ok: false})]}), operation: 'OTHER', recipeTypeOf})).toBe(null)
    })
})

describe('prerequisites across sections', () => {
    it('keeps the originating refusal while another section waits, and releases both after repair', () => {
        const broken = item('a', {ok: false})
        types.OTHER = {sourceRequirements: [
            declaration({id: 'first', section: SECTION, items: [broken]}),
            declaration({id: 'second', section: OTHER_SECTION, items: [item('b', {needs: ['a'], from: 'first'})]})
        ]}
        const model = {id: 'r', type: 'OTHER', model: {}}

        const reads = readsOf(model)

        expect(effective(reads, 'b')).toEqual({own: 'SUPPORTED', status: 'UNSUPPORTED', unmet: [['first|a', true]]})
        expect(requestGate({state: {}, recipe: model, operation: 'OUTPUT', recipeTypeOf})).toMatchObject({
            code: 'CONFIGURATION_UNMET', wait: false, withdraw: true,
            read: {declaration: {id: 'first', section: SECTION}, item: {id: 'a'}}
        })

        broken.facts.ok = true
        const repaired = {...model}

        expect(effective(readsOf(repaired), 'b')).toEqual({own: 'SUPPORTED', status: 'SUPPORTED', unmet: []})
        expect(requestGate({state: {}, recipe: repaired, operation: 'OUTPUT', recipeTypeOf})).toBeNull()
    })

    it('preserves its own diagnosis while another section is unmet and after that section is repaired', () => {
        const broken = item('a', {ok: false})
        types.OTHER = {sourceRequirements: [
            declaration({id: 'first', section: SECTION, items: [broken]}),
            declaration({id: 'second', section: OTHER_SECTION, items: [item('b', {ok: false, needs: ['a'], from: 'first'})]})
        ]}
        const model = {id: 'r', type: 'OTHER', model: {}}

        expect(effective(readsOf(model), 'b')).toEqual({own: 'UNSUPPORTED', status: 'UNSUPPORTED', unmet: [['first|a', true]]})
        broken.facts.ok = true
        const read = readsOf({...model}).find(read => read.item.id === 'b')

        expect(read.verdict.diagnostic).toEqual({code: 'BROKEN'})
        expect(read.unmetPrerequisites).toEqual([])
    })

    it('distinguishes incomplete configuration from a wrong value without rendering either diagnosis', () => {
        const reads = readsOf(recipe({items: [item('a', {ok: false, incomplete: true}), item('b', {ok: false})]}))

        expect(reads.map(({ownVerdict}) => ownVerdict.diagnostic)).toEqual([
            {code: 'UNFINISHED', incomplete: true}, {code: 'BROKEN'}
        ])
    })
})

const SECTION = {id: 'items', label: 'items.label'}
const OTHER_SECTION = {id: 'others', label: 'others.label'}

const REQUIREMENT = {
    id: 'test.items',
    evaluate: ({ok, incomplete}) => {
        if (ok !== false) {
            return {status: 'SUPPORTED'}
        }
        return {status: 'UNSUPPORTED', diagnostic: incomplete ? {code: 'UNFINISHED', incomplete} : {code: 'BROKEN'}}
    },
    describe: ({code}) => ({message: code, details: []})
}

function item(id, {ok = true, incomplete = false, needs = [], from = 'items'} = {}) {
    return {
        id, path: ['items', {id}], label: `Item ${id}`, facts: {ok, incomplete},
        prerequisites: needs.map(item => ({declaration: from, item}))
    }
}

function declaration({id, section, items, operations = ['OUTPUT'], requirement = REQUIREMENT}) {
    return {id, section, requirement, localFacts: () => ({}), items: () => items, operations}
}

function recipe({items, operations}) {
    types.ITEMS = {sourceRequirements: [declaration({id: 'items', section: SECTION, items, operations})]}
    return {id: 'r', type: 'ITEMS', model: {}}
}

function readsOf(recipe) {
    return readSourceRequirements({state: {}, recipe, recipeTypeOf})
}

function effective(reads, id) {
    const read = reads.find(read => read.item.id === id)
    return {
        own: read.ownVerdict.status,
        status: read.verdict.status,
        unmet: read.unmetPrerequisites.map(({declaration, item, read}) => [`${declaration}|${item}`, read])
    }
}
