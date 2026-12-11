import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {ScrollableList} from '~/widget/list'
import {DEFAULT_PORTAL_CONTAINER_ID} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container, portalContainer, root, store, restoreStore
const onSelect = vi.fn()

beforeEach(() => {
    store = createStore(
        (state = {dimensions: {width: 1024, height: 768}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    portalContainer = document.createElement('div')
    portalContainer.id = DEFAULT_PORTAL_CONTAINER_ID
    container = document.createElement('div')
    document.body.append(portalContainer, container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    portalContainer.remove()
    restoreStore()
    onSelect.mockClear()
})

describe('ScrollableList', () => {
    it('selects an option when it is clicked, and not one that is disabled', () => {
        const details = {value: 'details', label: 'Details', icon: 'user'}
        const google = {value: 'google', label: 'Google', icon: 'google', iconType: 'brands', disabled: true}
        mount([details, google])

        act(() => optionButton('Google').click())
        expect(onSelect).not.toHaveBeenCalled()

        act(() => optionButton('Details').click())
        expect(onSelect).toHaveBeenCalledWith(details)
    })

    it('shows a disabled option as disabled, with its icon', () => {
        mount([
            {value: 'details', label: 'Details', icon: 'user'},
            {value: 'google', label: 'Google', icon: 'google', iconType: 'brands', disabled: true}
        ])

        expect(optionButton('Details').hasAttribute('disabled')).toBe(false)
        expect(optionButton('Google').hasAttribute('disabled')).toBe(true)
        expect(optionButton('Google').querySelector('[data-icon="google"]')).not.toBeNull()
    })

    it('shows an option holding its own control in a popup when it is hovered', () => {
        const Popup = () => <span data-control/>
        mount([{key: 'language', label: 'Language', icon: 'language', popup: Popup}])

        act(() => optionButton('Language').dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))

        expect(portalContainer.querySelector('[data-control]')).not.toBeNull()
    })
})

const mount = options =>
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <ScrollableList options={options} onSelect={onSelect}/>
            </EventShield>
        </Provider>
    ))

const optionButton = label =>
    [...container.querySelectorAll('li > div')].find(({textContent}) => textContent === label)
