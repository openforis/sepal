import {defer, finalize} from 'rxjs'

import {actionBuilder} from '~/action-builder'
import {select, subscribe} from '~/store'
import {uuid} from '~/uuid'

import {historyRefused} from './listRefusals'

export const HISTORY_LIMIT = 50

// inFlight counts the list actions and history requests that have not ended. A list action changes the lists
// before its entry is recorded, and an undo or redo of several requests leaves them half applied in between, so
// the stacks are not checked against the lists meanwhile.
const EMPTY_HISTORY = {undo: [], redo: [], running: false, inFlight: 0}

// Entry handlers are injected so this file never reaches the API: kind -> {undo, redo, undone, redone}.
// undo(entry) and redo(entry) each return an Observable that completes once the server has applied the change. An
// Observable that never completes keeps the stack busy, so handlers must complete or error.
// undone(lists, entry) and redone(lists, entry) each return the lists, {folders, recipes}, as that undo or redo
// would leave them, or null where the server would refuse it.
let historyEntries = {}

export const setHistoryEntries = entries => {
    historyEntries = entries
}

// The store keeps a deep copy of each entry, so entries are found again by historyId, never by reference.
export const recordAction = entry => {
    const history = readHistory()
    writeHistory({
        ...history,
        undo: [...history.undo, {...entry, historyId: uuid()}].slice(-HISTORY_LIMIT),
        redo: []
    })
}

export const undo = () => run('undo', 'redo')

export const redo = () => run('redo', 'undo')

export const canUndo = history => canRun(history, 'undo')

export const canRedo = history => canRun(history, 'redo')

export const nextUndo = history => history?.undo?.at(-1)

export const nextRedo = history => history?.redo?.at(-1)

// For the requests of a list action or of a history entry: the stacks are checked once they have ended, and not
// while they run.
export const checkHistoryAfter = () => source$ =>
    defer(() => {
        addInFlight(1)
        return source$.pipe(
            finalize(() => {
                addInFlight(-1)
                checkHistory()
            })
        )
    })

// Checks the stacks each time the store takes a new folder or recipe list, which is how a change made in another
// tab arrives. The store tells of every change, so a list is new by its identity. Returns a function that stops it.
export const checkHistoryOnListChange = () => {
    let checked = {}
    return subscribe('process', () => {
        const lists = readLists()
        if (lists.folders !== checked.folders || lists.recipes !== checked.recipes) {
            checked = lists
            checkHistory()
        }
    })
}

const canRun = (history, stack) =>
    !history?.running && !!history?.[stack]?.length

const run = (from, to) => {
    const history = readHistory()
    if (!canRun(history, from)) {
        return
    }
    const entry = history[from].at(-1)
    writeHistory({...history, running: true})
    defer(() => historyEntries[entry.kind][from](entry)).pipe(
        checkHistoryAfter()
    ).subscribe({
        complete: () => {
            const current = readHistory()
            writeHistory({
                ...current,
                [from]: current[from].filter(e => e.historyId !== entry.historyId),
                [to]: [...current[to], entry],
                running: false
            })
        },
        error: error => {
            const current = readHistory()
            writeHistory({...current, [from]: newerThan(current[from], entry), running: false})
            historyRefused(error, {operation: from, action: entry.label})
        }
    })
}

// A refused entry cuts its stack as a conflict found by the check does. An action recorded while the request ran
// is newer, and stays.
const newerThan = (stack, {historyId}) =>
    stack.slice(stack.findIndex(entry => entry.historyId === historyId) + 1)

// A change made elsewhere can leave a step that the server would refuse. Undo and redo go in order, so that step
// and every step beyond it can no longer be reached, and they go. The lists also hold this tab's own writes, which
// fit their own steps.
const checkHistory = () => {
    const history = readHistory()
    const lists = readLists()
    if (history.inFlight || !lists.folders || !lists.recipes) {
        return
    }
    const undo = reachable(history.undo, 'undone', lists)
    const redo = reachable(history.redo, 'redone', lists)
    if (undo.length < history.undo.length || redo.length < history.redo.length) {
        writeHistory({...history, undo, redo})
    }
}

// The steps of a stack up to the first one that would be refused, from the next to run, each tested against the
// lists as the steps before it would leave them.
const reachable = (stack, outcome, lists) => {
    let after = lists
    for (let i = stack.length - 1; i >= 0; i--) {
        after = historyEntries[stack[i].kind]?.[outcome]?.(after, stack[i])
        if (!after) {
            return stack.slice(i + 1)
        }
    }
    return stack
}

const addInFlight = count => {
    const history = readHistory()
    writeHistory({...history, inFlight: (history.inFlight ?? 0) + count})
}

const readHistory = () =>
    select('process.listHistory') ?? EMPTY_HISTORY

const readLists = () =>
    ({folders: select('process.folders'), recipes: select('process.recipes')})

const writeHistory = history =>
    actionBuilder('LIST_HISTORY')
        .set('process.listHistory', history)
        .dispatch()
