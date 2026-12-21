import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {initStore, select} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {Tabs} from '~/widget/tabs/tabs'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TAB = {id: 'tab-1', title: 'My tab', placeholder: 'New tab'}

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

describe('Tabs title', () => {
    it('renames the selected tab and reports the renamed tab to the section', async () => {
        const onTitleChanged = vi.fn()
        const title = 'Renamed'
        await mountTabs({onTitleChanged})
        const input = titleInput()

        await act(async () => input.click())
        await act(async () => typeInto(input, title))
        await act(async () => input.blur())

        expect(select('section.tabs.0.title')).toBe(title)
        await act(() => vi.waitFor(() =>
            expect(onTitleChanged).toHaveBeenCalledWith(expect.objectContaining({id: TAB.id, title}))
        ))
    })

    it('keeps the selected tab\'s title read-only when the section opts out of renaming', async () => {
        await mountTabs({readOnlyTitles: true})
        const input = titleInput()

        await act(async () => input.click())

        expect(input.readOnly).toBe(true)
    })

    it('keeps a landing tab\'s title read-only', async () => {
        await mountTabs({isLandingTab: () => true})
        const input = titleInput()

        await act(async () => input.click())

        expect(input.readOnly).toBe(true)
    })

    it('lets a section with a landing tab rename its other tabs', async () => {
        await mountTabs({isLandingTab: () => false})
        const input = titleInput()

        await act(async () => input.click())

        expect(input.readOnly).toBe(false)
    })
})

describe('Tabs new tab', () => {
    it('names the section\'s first tab with the section\'s placeholder', async () => {
        const newTabPlaceholder = 'Apps'

        await mountTabs({newTabPlaceholder}, [])

        expect(select('section.tabs.0.placeholder')).toBe(newTabPlaceholder)
    })

    it('names an added tab with the section\'s placeholder', async () => {
        const newTabPlaceholder = 'Apps'
        await mountTabs({newTabPlaceholder})

        await act(async () => addTabButton().click())

        expect(select('section.tabs.1.placeholder')).toBe(newTabPlaceholder)
    })
})

describe('Tabs close', () => {
    it('closes a middle-clicked tab and keeps the selection', async () => {
        const otherTab = {id: 'tab-2', title: 'Other tab', placeholder: 'New tab'}
        await mountTabs({}, [TAB, otherTab])

        await act(async () => middleClick(tabHandle(otherTab)))

        await act(() => vi.waitFor(() =>
            expect(select('section.tabs').map(({id}) => id)).toEqual([TAB.id])
        ))
        expect(select('section.selectedTabId')).toBe(TAB.id)
    })

    it('routes a middle click through the section\'s close hook', async () => {
        const onClose = vi.fn()
        await mountTabs({onClose})

        await act(async () => middleClick(tabHandle(TAB)))

        expect(onClose).toHaveBeenCalledWith(expect.objectContaining({id: TAB.id}), expect.any(Function))
        expect(select('section.tabs.0.id')).toBe(TAB.id)
    })
})

const mountTabs = async (props, tabs = [TAB]) => {
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}, section: {tabs, selectedTabId: tabs[0]?.id}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <Tabs label='Section' statePath='section' {...props}>
                    {() => null}
                </Tabs>
            </EventShield>
        </Provider>
    ))
}

const titleInput = () =>
    container.querySelector('input')

const addTabButton = () =>
    container.querySelector('svg[data-icon="plus"]').closest('button')

const tabHandle = ({title}) =>
    [...container.querySelectorAll('input')].find(input => input.value === title)

const middleClick = element =>
    element.dispatchEvent(new MouseEvent('auxclick', {button: 1, bubbles: true}))

const typeInto = (input, value) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setValue.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
}
