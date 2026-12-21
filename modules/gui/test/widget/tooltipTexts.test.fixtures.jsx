import {afterEach, beforeEach, vi} from 'vitest'

import * as tooltip from '~/widget/tooltip'

import {tooltipText} from './tooltip.test.fixtures'

// A tooltip's text is rendered where the tooltip is attached, as data-tooltip, to be read without hovering.
export const stubTooltipTexts = () => {
    let spy
    beforeEach(() => {
        spy = vi.spyOn(tooltip, 'Tooltip').mockImplementation(({msg, disabled, children}) => {
            const lines = disabled ? [] : [msg].flat().map(tooltipText).filter(line => typeof line === 'string')
            return lines.length ? <span data-tooltip={JSON.stringify(lines)}>{children}</span> : children
        })
    })
    afterEach(() => spy.mockRestore())
}
