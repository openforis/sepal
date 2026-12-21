import {legacy_createStore as createStore} from 'redux'
import {firstValueFrom, of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {runApp$} from '~/apps'
import {initStore} from '~/store'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'

// The session report is pushed into the store by the worker/session websocket; runApp$ reads it
// through select/subscribe. `pushReport` replaces the report the way a push would.
const APP = {path: '/sandbox/shiny/foo', endpoint: 'shiny', label: 'Foo'}
const requestSession$ = vi.fn()
const startServer$ = vi.fn()

stubPanelApi(() => ({apps: {requestSession$, startServer$}}))

let store, restoreStore

const reducer = (state = {apps: {list: [APP]}}, {type, sessions}) =>
    type === 'REPORT'
        ? {...state, user: {currentUserReport: {sessions}}}
        : state

const pushReport = sessions =>
    store.dispatch({type: 'REPORT', sessions})

describe('runApp$', () => {
    beforeEach(() => {
        requestSession$.mockReset().mockReturnValue(of({id: 's-1', status: 'STARTED'}))
        startServer$.mockReset().mockReturnValue(of(undefined))
        store = createStore(reducer)
        restoreStore = initStore(store)
    })

    afterEach(() => restoreStore())

    it('forwards the instance selection and app path', async () => {
        const session = await firstValueFrom(runApp$(APP.path, {instanceType: 'M6aXlarge', sessionId: 's-1'}))
        expect(requestSession$).toHaveBeenCalledWith({
            endpoint: 'shiny', appPath: APP.path, appLabel: 'Foo', sessionId: 's-1', instanceType: 'M6aXlarge'
        })
        expect(session).toEqual({id: 's-1', status: 'STARTED'})
    })

    it('resolves immediately when the session is already reported ACTIVE', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        pushReport([{id: 's-1', status: 'ACTIVE'}])
        const session = await firstValueFrom(runApp$('/sandbox/shiny/foo', {}))
        expect(session).toEqual({id: 's-1', status: 'ACTIVE'})
    })

    it('reports the session via onSession, then waits for the report to say ACTIVE', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        const onSession = vi.fn()
        const sessionPromise = firstValueFrom(runApp$('/sandbox/shiny/foo', {onSession}))
        expect(onSession).toHaveBeenCalledWith({id: 's-1', status: 'STARTING'})

        pushReport([{id: 's-1', status: 'STARTING'}])
        pushReport([{id: 's-1', status: 'ACTIVE'}])

        expect(await sessionPromise).toEqual({id: 's-1', status: 'ACTIVE'})
    })

    it('ignores other users sessions in the report', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        const sessionPromise = firstValueFrom(runApp$('/sandbox/shiny/foo', {}))

        pushReport([{id: 's-other', status: 'ACTIVE'}, {id: 's-1', status: 'STARTING'}])
        pushReport([{id: 's-other', status: 'ACTIVE'}, {id: 's-1', status: 'ACTIVE'}])

        expect(await sessionPromise).toEqual({id: 's-1', status: 'ACTIVE'})
    })

    // A failed launch closes the session, so it drops out of the report. Without this the app tab
    // would spin forever instead of showing the failure.
    it('fails when the session disappears from the report before starting', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        const sessionPromise = firstValueFrom(runApp$('/sandbox/shiny/foo', {}))

        pushReport([{id: 's-1', status: 'STARTING'}])
        pushReport([])

        await expect(sessionPromise).rejects.toThrow('Session s-1 closed before it started')
    })

    // The session is absent from the store until the first push lands; that must not be mistaken
    // for a closed session.
    it('does not fail when the session is not in the report yet', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        const sessionPromise = firstValueFrom(runApp$('/sandbox/shiny/foo', {}))

        pushReport([])
        pushReport([{id: 's-1', status: 'STARTING'}])
        pushReport([{id: 's-1', status: 'ACTIVE'}])

        expect(await sessionPromise).toEqual({id: 's-1', status: 'ACTIVE'})
    })

    it('starts the endpoint server once the session is ACTIVE, reporting the phase', async () => {
        requestSession$.mockReturnValueOnce(of({id: 's-1', status: 'STARTING'}))
        const onPhase = vi.fn()
        const sessionPromise = firstValueFrom(runApp$('/sandbox/shiny/foo', {onPhase}))
        expect(startServer$).not.toHaveBeenCalled()

        pushReport([{id: 's-1', status: 'ACTIVE'}])

        expect(await sessionPromise).toEqual({id: 's-1', status: 'ACTIVE'})
        expect(onPhase).toHaveBeenCalledWith('STARTING_SERVER')
        expect(startServer$).toHaveBeenCalledWith({sessionId: 's-1', endpoint: 'shiny'})
    })

    it('fails when the endpoint server cannot be started', async () => {
        startServer$.mockReturnValueOnce(throwError(() => new Error('502')))
        await expect(firstValueFrom(runApp$('/sandbox/shiny/foo', {}))).rejects.toThrow('502')
    })
})
