import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {historyEntries} from '~/app/home/body/process/recipeList/historyEntries'
import {checkHistoryOnListChange, recordAction, setHistoryEntries} from '~/app/home/body/process/recipeList/listHistory'
import {initStore, select} from '~/store'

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

let release, stopWatching

afterEach(() => {
    stopWatching?.()
    stopWatching = null
    release()
    setHistoryEntries(historyEntries)
})

const install = () => {
    release = initStore(createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {process: {folders: [], recipes: []}}
    ))
}

beforeEach(() => {
    install()
    stopWatching = checkHistoryOnListChange()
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
