import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {initStore, select} from '~/store'
import {closeTab, reorderedTabs, setTabPlaceholder} from '~/widget/tabs/tabActions'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

const tab = id => ({id, title: `title-${id}`})

describe('reorderedTabs', () => {
    it('returns the tabs in the given id order', () => {
        const tabs = [tab('a'), tab('b'), tab('c')]
        expect(reorderedTabs(tabs, ['c', 'a', 'b']).map(({id}) => id))
            .toEqual(['c', 'a', 'b'])
    })

    it('preserves the current entry objects (concurrent field updates survive)', () => {
        const tabs = [tab('a'), tab('b')]
        const [first] = reorderedTabs(tabs, ['b', 'a'])
        expect(first).toBe(tabs[1])
    })

    it('ignores unknown ids', () => {
        const tabs = [tab('a'), tab('b')]
        expect(reorderedTabs(tabs, ['b', 'ghost', 'a']).map(({id}) => id))
            .toEqual(['b', 'a'])
    })

    it('keeps tabs missing from the id list, in order, at the end', () => {
        const tabs = [tab('a'), tab('b'), tab('c'), tab('d')]
        expect(reorderedTabs(tabs, ['c', 'a']).map(({id}) => id))
            .toEqual(['c', 'a', 'b', 'd'])
    })

    it('handles empty inputs', () => {
        expect(reorderedTabs([], ['a'])).toEqual([])
        expect(reorderedTabs([tab('a')], [])).toEqual([tab('a')])
    })
})

describe('closeTab', () => {
    let release

    afterEach(() => release?.())

    const holdTabs = (tabs, selectedTabId) => {
        const initial = {process: {tabs, selectedTabId}}
        release = initStore(createStore((state = initial, action) => action.reduce ? action.reduce(state) : state))
    }

    it.each([
        ['selects the next tab when the selected tab closes', 'b', 'b', 'c', ['a', 'c']],
        ['keeps the selected tab when a background tab closes', 'a', 'c', 'c', ['b', 'c']],
        ['leaves the tabs alone when none has the id', 'missing', 'b', 'b', ['a', 'b', 'c']]
    ])('%s', (_description, id, selectedTabId, selected, remaining) => {
        holdTabs([tab('a'), tab('b'), tab('c')], selectedTabId)

        closeTab(id, 'process')
        if (id !== 'missing') {
            expect(select(['process', 'tabs', {id}, 'ui.closing'])).toBe(true)
        }
        return new Promise(resolve => setImmediate(resolve)).then(() => {
            expect(select('process.tabs').map(({id}) => id)).toEqual(remaining)
            expect(select('process.selectedTabId')).toBe(selected)
        })
    })
})

describe('setTabPlaceholder', () => {
    let release

    afterEach(() => release?.())

    const holdTabs = tabs => {
        const initialState = {terminal: {tabs}}
        release = initStore(createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state))
    }

    it('names the identified tab only, leaving its title and its sibling as they are', () => {
        holdTabs([
            {id: 'tab-1', title: 'My shell', placeholder: ''},
            {id: 'tab-2', title: 'Other', placeholder: '2: calm-river'}
        ])

        setTabPlaceholder('1: lazy-paper', 'terminal', 'tab-1')

        expect(select(['terminal', 'tabs'])).toEqual([
            {id: 'tab-1', title: 'My shell', placeholder: '1: lazy-paper'},
            {id: 'tab-2', title: 'Other', placeholder: '2: calm-river'}
        ])
    })

    // Tabs are reordered by dragging, so naming the tab at an index would name whichever tab sits there now.
    it('names the tab by identity after the tabs have been reordered', () => {
        holdTabs([{id: 'tab-2', title: 'Other', placeholder: ''}, {id: 'tab-1', title: 'My shell', placeholder: ''}])

        setTabPlaceholder('1: lazy-paper', 'terminal', 'tab-1')

        expect(select(['terminal', 'tabs']).map(({id, placeholder}) => [id, placeholder])).toEqual([['tab-2', ''], ['tab-1', '1: lazy-paper']])
    })

    it('restores the default label when there is no placeholder', () => {
        holdTabs([{id: 'tab-1', title: '', placeholder: '1: lazy-paper'}])

        setTabPlaceholder('', 'terminal', 'tab-1')

        expect(select(['terminal', 'tabs', {id: 'tab-1'}, 'placeholder'])).toBe('widget.tabs.newTab')
    })
})
