// The admin panel of every user's sessions, over the real panel, activation and session list. Only the sessions
// service answers from here.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, throwError} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {GlobalSessions} from '~/app/home/user/globalSessions'
import {initStore} from '~/store'
import {msg} from '~/translate'
import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import crudStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {pressButton} from '~test/accountsInteraction.test.fixtures'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

import {aSession, useEnglish} from './userSessions.test.fixtures'

useEnglish()

const sessions = {globalSessions$: vi.fn(), stopUserSession$: vi.fn()}

stubPanelApi(() => ({
    sessions: {
        globalSessions$: () => sessions.globalSessions$(),
        stopUserSession$: session => sessions.stopUserSession$(session),
        sessionUsage$: () => NEVER
    }
}))

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CONTEXT_PATH = ['activation', 'contexts', 'root']

let root, container, restoreStore

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    sessions.globalSessions$.mockReset()
    sessions.stopUserSession$.mockReset()
})

describe('the global sessions panel', () => {
    it('lists every user\'s sessions, counted in the header', () => {
        render(of({sessions: [alices, bobs]}))

        expect(listed()).toEqual(['alice', 'bob'])
        expect(document.body.textContent).toContain('Global sessions')
        expect(document.body.textContent).toContain('2 active')
    })

    it('offers no way to start sessions or stop them all', () => {
        render(of({sessions: [alices]}))

        expect(panelButtons().map(({textContent}) => textContent)).toEqual(['Close'])
    })

    it('drops a session from the list once it is stopped', () => {
        sessions.stopUserSession$.mockReturnValue(of(null))
        render(of({sessions: [alices, bobs]}))

        act(() => pressButton(trashButtons()[0]))
        act(() => buttonLabelled(msg('widget.safetyButton.label')).click())

        expect(sessions.stopUserSession$).toHaveBeenCalledWith(alices)
        expect(listed()).toEqual(['bob'])
    })

    it('says so when the sessions cannot be loaded', () => {
        render(throwError(() => new Error('down')))

        expect(document.body.textContent).toContain('Could not load the sessions.')
    })

    it('closes without leaving anything open', () => {
        render(of({sessions: [alices]}))

        expect(document.body.textContent).toContain('Global sessions')
        act(() => buttonLabelled('Close').click())

        expect(document.body.textContent).not.toContain('Global sessions')
    })
})

const alices = aSession({id: 's1', username: 'alice'})
const bobs = aSession({id: 's2', username: 'bob'})

const render = loaded$ => {
    sessions.globalSessions$.mockReturnValue(loaded$)
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}}, action) => action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <ActivationContext id='root'>
                    <GlobalSessions/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
    act(() => {
        expect(activateIn(CONTEXT_PATH, 'globalSessions')).toBe(true)
    })
}

const listed = () => [...document.querySelectorAll(`.${crudStyles.title}`)]
    .map(title => title.firstChild.firstChild.textContent)

const buttons = () => [...document.querySelectorAll('button')]

const buttonLabelled = label => buttons().find(button => button.textContent === label)

const trashButtons = () => buttons().filter(button => button.querySelector('svg[data-icon="trash"]'))

const panelButtons = () => buttons().filter(button => !button.closest(`.${crudStyles.container}`))
