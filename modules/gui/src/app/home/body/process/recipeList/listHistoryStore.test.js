import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {beforeEach, describe, expect, it, vi} from 'vitest'

// The history against the real store and action builder: a list counts as new by its identity in the store, the
// check writes the cut stacks while the store is telling its listeners, and entries come back as copies.
vi.mock('./listRefusals', () => ({historyRefused: () => {}}))

const {actionBuilder} = await import('~/action-builder')
const {initStore, select} = await import('~/store')
const {checkHistoryOnListChange, recordAction, setHistoryEntries} = await import('./listHistory')

describe('checking the stacks when the store takes a new list', () => {
    it('cuts the undo stack at the step the new folder list no longer fits', () => {
        useHandlers({undone: fitsWhileListed})
        storeTakes('folders', ['first', 'second', 'third'])
        recordAction(entry('first'))
        recordAction(entry('second'))
        recordAction(entry('third'))

        storeTakes('folders', ['first', 'third'])

        expect(select('process.listHistory').undo.map(({label}) => label)).toEqual(['third'])
    })

    it('checks once for a new list, and not when something else in the store changes', () => {
        const undone = vi.fn(lists => lists)
        useHandlers({undone})
        recordAction(entry('first'))
        storeTakes('folders', ['first'])
        const checks = undone.mock.calls.length

        actionBuilder('SELECT_FOLDER').set('process.folderId', 'elsewhere').dispatch()
        expect(undone).toHaveBeenCalledTimes(checks)

        storeTakes('recipes', [{id: 'r1'}])
        expect(undone).toHaveBeenCalledTimes(checks + 1)
    })
})

const KIND = 'fake'

beforeEach(() => {
    initStore(createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {process: {folders: [], recipes: []}}
    ))
    checkHistoryOnListChange()
})

const entry = label => ({kind: KIND, label})

const useHandlers = handlers => setHistoryEntries({[KIND]: {
    undo: () => of(null),
    redo: () => of(null),
    undone: lists => lists,
    redone: lists => lists,
    ...handlers
}})

// A step that fits only while the folder list names it.
const fitsWhileListed = (lists, {label}) => lists.folders.includes(label) ? lists : null

const storeTakes = (list, value) =>
    actionBuilder('SET_LIST').set(`process.${list}`, value).dispatch()
