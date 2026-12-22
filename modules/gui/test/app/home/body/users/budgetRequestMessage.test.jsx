import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {BudgetRequestMessage} from '~/app/home/body/users/budgetRequestMessage'
import {initStore} from '~/store'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

// The text a user wrote with a budget update request, as an admin reads it.

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, restoreStore, heights = []

afterEach(async () => {
    await act(async () => root?.unmount())
    container?.remove()
    restoreStore?.()
    heights.forEach(spy => spy.mockRestore())
    heights = []
})

describe('a budget request message', () => {
    it('opens and closes with its caret when it is longer than what is shown', async () => {
        renderedHeights({full: 120, shown: 40})
        await render('A long story')
        expect(isCollapsed()).toBe(true)

        await act(async () => caret().click())
        expect(isCollapsed()).toBe(false)

        await act(async () => caret().click())
        expect(isCollapsed()).toBe(true)
    })

    it('has a caret with nothing to open when all of it is shown', async () => {
        renderedHeights({full: 40, shown: 40})
        await render('Short')

        expect(container.textContent).toBe('Short')
        expect(caret().disabled).toBe(true)
    })

    it('shows nothing for a blank text', async () => {
        await render('  ')

        expect(container.textContent).toBe('')
    })
})

const render = async message => {
    restoreStore = initStore(createStore((state = {dimensions: {width: 1024, height: 768}}) => state))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(<BudgetRequestMessage message={message}/>))
}

// jsdom lays nothing out: the height of the whole text, and of the lines shown of it.
const renderedHeights = ({full, shown}) => {
    heights = [
        vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(full),
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(shown)
    ]
}

const caret = () => container.querySelector('button')

const isCollapsed = () => caret().getAttribute('aria-expanded') === 'false'
