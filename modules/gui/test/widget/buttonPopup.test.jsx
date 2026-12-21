import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {initStore} from '~/store'
import {Button} from '~/widget/button'
import buttonStyles from '~/widget/button.module.css'
import {ButtonGroup} from '~/widget/buttonGroup'
import {ButtonPopup} from '~/widget/buttonPopup'
import {EventShield} from '~/widget/eventShield'
import {DEFAULT_PORTAL_CONTAINER_ID} from '~/widget/portal'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container, portal, root, store, restoreStore

beforeEach(() => {
    store = createStore(() => ({dimensions: {width: 1280, height: 800}}))
    restoreStore = initStore(store)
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
    restoreStore()
})

const render = children => act(() => root.render(
    <Provider store={store}>
        <EventShield>{children}</EventShield>
    </Provider>
))

describe('ButtonPopup disabled state', () => {
    const picker = () => portal.querySelector('[data-testid="picker"]')

    const show = disabled => render(
        <ButtonPopup disabled={disabled}>
            <div data-testid='picker'/>
        </ButtonPopup>
    )

    it('stays closed when re-enabled after being disabled while open', () => {
        show(false)
        act(() => container.querySelector('button').click())
        expect(picker()).not.toBeNull()

        show(true)
        expect(picker()).toBeNull()

        show(false)
        expect(picker()).toBeNull()
    })
})

describe('ButtonPopup in a joined group', () => {
    it('leaves the buttons in its popup out of the group', () => {
        render(
            <ButtonGroup spacing='none'>
                <Button label='before'/>
                <ButtonPopup label='open'>
                    <Button label='inside'/>
                </ButtonPopup>
                <Button label='after'/>
            </ButtonGroup>
        )
        act(() => buttonLabelled(container, 'open').click())

        expect(isJoined(buttonLabelled(portal, 'inside'))).toBe(false)
    })

    const buttonLabelled = (element, label) =>
        [...element.querySelectorAll('button')].find(({textContent}) => textContent.includes(label))

    const isJoined = button =>
        button.classList.contains(buttonStyles['join-left']) || button.classList.contains(buttonStyles['join-right'])
})
