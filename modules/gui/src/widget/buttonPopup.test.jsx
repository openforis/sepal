import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {currentStore, initStore} from '~/store'

import {ButtonPopup} from './buttonPopup'
import {EventShield} from './eventShield'
import {DEFAULT_PORTAL_CONTAINER_ID} from './portal'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('ButtonPopup disabled state', () => {
    let container, portal, root, store, previousStore

    const render = disabled => {
        act(() => root.render(
            <Provider store={store}>
                <EventShield>
                    <ButtonPopup disabled={disabled}>
                        <div data-testid='picker'/>
                    </ButtonPopup>
                </EventShield>
            </Provider>
        ))
    }

    const picker = () => portal.querySelector('[data-testid="picker"]')

    beforeEach(() => {
        previousStore = currentStore()
        store = createStore(() => ({dimensions: {width: 1280, height: 800}}))
        initStore(store)
        portal = document.createElement('div')
        portal.id = DEFAULT_PORTAL_CONTAINER_ID
        container = document.createElement('div')
        document.body.append(portal, container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        portal.remove()
        initStore(previousStore)
    })

    it('stays closed when re-enabled after being disabled while open', () => {
        render(false)
        act(() => container.querySelector('button').click())
        expect(picker()).not.toBeNull()

        render(true)
        expect(picker()).toBeNull()

        render(false)
        expect(picker()).toBeNull()
    })
})
