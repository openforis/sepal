import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {ButtonSelect} from '~/widget/buttonSelect'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const OPTIONS = [{value: 'profile', label: 'Profile'}, {value: 'logout', label: 'Log out'}]

const TOOLTIP_DELAY_MS = 750

let container, root, store, restoreStore

beforeEach(() => {
    store = createStore((state = {dimensions: {width: 1024, height: 768}}) => state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
})

describe('ButtonSelect', () => {
    it('chooses an option from the list its button opens, then closes the list', () => {
        const onSelect = vi.fn()
        renderSelect({icon: 'user', onSelect})

        act(() => button().click())
        expect(optionLabels()).toEqual(['Profile', 'Log out'])
        act(() => option('Log out').click())

        expect(onSelect).toHaveBeenCalledWith(OPTIONS[1])
        expect(optionLabels()).toEqual([])
    })

    it('closes the list when its button is clicked again', () => {
        renderSelect({icon: 'user'})

        act(() => button().click())
        act(() => button().click())

        expect(optionLabels()).toEqual([])
    })

    // A shortcut stands for a click on the button, so a split button gives it to its action, not to its options.
    it('gives its keybinding to the action of a split button, not to the chevron', () => {
        const onClick = vi.fn()
        renderSelect({keybinding: 'Ctrl+n', onClick})

        act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'n', ctrlKey: true, bubbles: true})))

        expect(onClick).toHaveBeenCalledTimes(1)
        expect(optionLabels()).toEqual([])
    })

    // The tooltip would otherwise sit on top of the options it describes.
    it('hides its tooltip while the options are open, and shows it again once they close', () => {
        vi.useFakeTimers()
        renderSelect({icon: 'user', tooltip: 'Your profile'})
        act(() => button().dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        const beforeOpen = tooltipVisibility()

        act(() => button().click())
        const whileOpen = tooltipVisibility()
        act(() => button().click())

        expect([beforeOpen, whileOpen, tooltipVisibility()]).toEqual(['visible', 'hidden', 'visible'])
    })
})

const renderSelect = props => act(() => root.render(
    <Provider store={store}>
        <EventShield>
            <PortalContainer/>
            <ButtonSelect options={OPTIONS} {...props}/>
        </EventShield>
    </Provider>
))

const button = () => container.querySelector('button')

const options = () => [...document.querySelectorAll('[data-hook="option"]')]

const option = label => options().find(element => element.textContent === label)

const optionLabels = () => options().map(element => element.textContent)

const tooltipVisibility = () => document.querySelector('.rc-tooltip')?.style.visibility
