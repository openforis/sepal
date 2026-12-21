import {afterEach, beforeEach, vi} from 'vitest'

// jsdom lays nothing out, so a FastList never measures its rows, never leaves its samplers and never binds its keys.
// Each row is given ROW_HEIGHT, measured as the list measures it, so the list draws and answers the arrow keys.
export const stubFastListLayout = () => {
    let layout
    beforeEach(() => {
        layout = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
            const index = this.getAttribute('data-fast-list-index')
            return index === null
                ? {top: 0, height: this.querySelectorAll('[data-fast-list-index]').length * ROW_HEIGHT}
                : {top: Number(index) * ROW_HEIGHT, bottom: (Number(index) + 1) * ROW_HEIGHT}
        })
    })
    afterEach(() => layout.mockRestore())
}

const ROW_HEIGHT = 20
