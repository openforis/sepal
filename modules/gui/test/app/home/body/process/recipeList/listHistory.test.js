import {legacy_createStore as createStore} from 'redux'
import {of, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {historyEntries} from '~/app/home/body/process/recipeList/historyEntries'
import {
    canRedo, canUndo, checkHistoryOnListChange, HISTORY_LIMIT, nextRedo, nextUndo, recordAction, redo,
    setHistoryEntries, undo
} from '~/app/home/body/process/recipeList/listHistory'
import * as listRefusals from '~/app/home/body/process/recipeList/listRefusals'
import {initStore, select} from '~/store'

import {stubPanelFunctions} from '../recipeSession/panelDependencies.test.fixtures'

const world = {refusals: []}
stubPanelFunctions(listRefusals, {
    historyRefused: (error, options) => world.refusals.push({error, options})
})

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
        {process: {}}
    ))
}

beforeEach(() => {
    install()
    world.refusals = []
    useHandlers({})
})

describe('the undo and redo stack', () => {
    it('undoes the last action, then redoes it', () => {
        const calls = []
        const first = entry('first')
        const second = entry('second')
        useHandlers({
            undo: e => {
                calls.push(['undo', e.label])
                return of(null)
            },
            redo: e => {
                calls.push(['redo', e.label])
                return of(null)
            }
        })
        recordAction(first)
        recordAction(second)

        undo()
        expect(nextUndo(history())).toMatchObject(first)
        expect(nextRedo(history())).toMatchObject(second)

        redo()
        expect(nextUndo(history())).toMatchObject(second)
        expect(canRedo(history())).toBe(false)
        expect(calls).toEqual([['undo', 'second'], ['redo', 'second']])
    })

    it('clears redo when a new action is recorded', () => {
        useHandlers({undo: () => of(null)})
        recordAction(entry('first'))
        undo()
        expect(canRedo(history())).toBe(true)

        recordAction(entry('second'))

        expect(canRedo(history())).toBe(false)
        expect(nextUndo(history()).label).toBe('second')
    })

    it('keeps only the last 50 actions', () => {
        for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
            recordAction(entry(`action ${i}`))
        }

        expect(history().undo).toHaveLength(50)
        expect(history().undo[0].label).toBe('action 5')
        expect(nextUndo(history()).label).toBe(`action ${HISTORY_LIMIT + 4}`)
    })

    it('runs one history request at a time, ignoring undo while one is running', () => {
        const request = new Subject()
        const undone = vi.fn(() => request)
        useHandlers({undo: undone})
        recordAction(entry('first'))
        recordAction(entry('second'))

        undo()
        undo()
        redo()

        expect(undone).toHaveBeenCalledTimes(1)
        expect(canUndo(history())).toBe(false)

        request.complete()

        expect(canUndo(history())).toBe(true)
        expect(nextRedo(history()).label).toBe('second')
    })

    // The refused step is the next to undo, so every older step is beyond it.
    it('drops a refused undo and every older step, keeps redo, and reports it', () => {
        const refusal = {response: {code: 'FOLDER_CHANGED'}}
        const request = new Subject()
        recordAction(entry('first'))
        recordAction(entry('second'))
        recordAction(entry('third'))
        undo()
        useHandlers({undo: () => request})

        undo()
        request.error(refusal)

        expect(labels(history().undo)).toEqual([])
        expect(labels(history().redo)).toEqual(['third'])
        expect(history().running).toBe(false)
        expect(world.refusals).toEqual([{error: refusal, options: {operation: 'undo', action: 'second'}}])
    })

    it('drops a refused redo and every step after it, keeps undo, and reports it', () => {
        const refusal = {response: {code: 'FOLDER_CHANGED'}}
        recordAction(entry('first'))
        recordAction(entry('second'))
        recordAction(entry('third'))
        undo()
        undo()
        useHandlers({redo: () => throwError(() => refusal)})

        redo()

        expect(labels(history().redo)).toEqual([])
        expect(labels(history().undo)).toEqual(['first'])
        expect(world.refusals).toEqual([{error: refusal, options: {operation: 'redo', action: 'second'}}])
    })

    it('keeps an action recorded while the refused undo ran', () => {
        const request = new Subject()
        useHandlers({undo: () => request})
        recordAction(entry('first'))
        recordAction(entry('second'))
        undo()
        recordAction(entry('third'))

        request.error({response: {code: 'FOLDER_CHANGED'}})

        expect(labels(history().undo)).toEqual(['third'])
    })

    it('recovers from an unregistered kind or a handler that throws', () => {
        setHistoryEntries({})
        recordAction({kind: 'unknown', label: 'lost'})
        undo()
        expect(history().running).toBe(false)
        expect(history().undo).toEqual([])

        const failure = new Error('bad values')
        useHandlers({undo: () => {
            throw failure
        }})
        recordAction(entry('broken'))
        undo()

        expect(history().running).toBe(false)
        expect(history().undo).toEqual([])
        expect(world.refusals.at(-1)).toEqual({error: failure, options: {operation: 'undo', action: 'broken'}})
    })

    it('keeps the stacks when navigating between folders', () => {
        recordAction(entry('first'))

        actionBuilder('SELECT_FOLDER').set('process.folderId', 'other-folder').dispatch()
        recordAction(entry('second'))

        expect(labels(history().undo)).toEqual(['first', 'second'])
    })
})

describe('checking the stacks against the lists', () => {
    // An undo of several requests leaves the lists half applied between them.
    it('does not check while an undo is in flight, and checks once it has ended', () => {
        const request = new Subject()
        useHandlers({undo: () => request, undone: fitsWhileListed, redone: fitsWhileListed})
        stopWatching = checkHistoryOnListChange()
        recordAction(entry('first'))
        recordAction(entry('second'))
        undo()

        storeTakes({folders: ['second'], recipes: []})
        expect(labels(history().undo)).toEqual(['first', 'second'])

        request.complete()
        expect(labels(history().undo)).toEqual([])
        expect(labels(history().redo)).toEqual(['second'])
    })

    it('does not check until both lists have loaded', () => {
        useHandlers({undone: () => null})
        stopWatching = checkHistoryOnListChange()
        recordAction(entry('first'))

        storeTakes({folders: []})
        expect(canUndo(history())).toBe(true)

        storeTakes({recipes: []})
        expect(canUndo(history())).toBe(false)
    })
})

const KIND = 'fake'

const entry = label => ({kind: KIND, label})

const history = () => select('process.listHistory')

const labels = stack => stack.map(({label}) => label)

// Every step fits whatever the lists hold, unless a test says otherwise.
const useHandlers = handlers => setHistoryEntries({[KIND]: {
    undo: () => of(null),
    redo: () => of(null),
    undone: lists => lists,
    redone: lists => lists,
    ...handlers
}})

// A step that fits only while the folder list names it.
const fitsWhileListed = (lists, {label}) => lists.folders.includes(label) ? lists : null

const storeTakes = ({folders, recipes}) => {
    folders && actionBuilder('SET_FOLDERS').set('process.folders', folders).dispatch()
    recipes && actionBuilder('SET_RECIPES').set('process.recipes', recipes).dispatch()
}
