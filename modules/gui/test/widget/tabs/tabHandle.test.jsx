import {act} from 'react'
import {NEVER} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {Scrollable} from '~/widget/scrollable'
import {TabHandle} from '~/widget/tabs/tabHandle'
import tabStyles from '~/widget/tabs/tabHandle.module.css'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

describe('TabHandle tooltip', () => {
    let root

    beforeEach(() => {
        vi.useFakeTimers()
        root = guiRoot({apps: {tabs: [{id: 'tab-1', title: 'My app'}]}})
    })

    afterEach(() => {
        root.dispose()
        vi.useRealTimers()
    })

    const mount = props => root.render(
        <Scrollable>
            <TabHandle id='tab-1' statePath='apps' title='My app' tabBusy$={() => NEVER} tooltip='/Kenya/My app' {...props}/>
        </Scrollable>
    )

    const tooltip = () => [...document.querySelectorAll('.rc-tooltip:not(.rc-tooltip-hidden)')]
        .find(node => node.textContent === '/Kenya/My app' && node.style.visibility !== 'hidden')

    const hoverTitle = () => {
        const title = root.container.querySelector(`.${tabStyles.titleTooltip}`)
        act(() => title.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(1000))
    }

    it('gives the tooltip it is handed', () => {
        mount()
        hoverTitle()

        expect(tooltip()).toBeDefined()
    })

    it('hides the tooltip while the title is edited, keeping the same input, and shows it again after', () => {
        mount({selected: true})
        const input = root.container.querySelector('input')
        hoverTitle()
        expect(tooltip()).toBeDefined()

        act(() => input.click())

        expect(tooltip()).toBeUndefined()
        expect(root.container.querySelector('input')).toBe(input)

        act(() => input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})))
        hoverTitle()

        expect(tooltip()).toBeDefined()
    })
})
