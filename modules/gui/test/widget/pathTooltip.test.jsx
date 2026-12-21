import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, describe, expect, it} from 'vitest'

import {PathTooltip} from '~/widget/pathTooltip'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('PathTooltip', () => {
    it('shows one row per level, each starting with a slash', () => {
        show(<PathTooltip path='Kenya/2024/rift timeseries'/>)

        expect(rows().map(({text}) => text)).toEqual(['/Kenya', '/2024', '/rift timeseries'])
    })

    it('indents each row one step further than the one above', () => {
        show(<PathTooltip path='Kenya/2024/rift timeseries'/>)

        expect(rows().map(({level}) => level)).toEqual(['0', '1', '2'])
    })

    it('reads a path with a leading slash as one without', () => {
        show(<PathTooltip path='/Kenya/2024'/>)

        expect(rows()).toEqual([{text: '/Kenya', level: '0'}, {text: '/2024', level: '1'}])
    })
})

let container
let unmount

afterEach(() => unmount?.())

const show = element => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(element))
    unmount = () => {
        act(() => root.unmount())
        container.remove()
    }
}

const rows = () =>
    [...container.firstChild.children].map(row => ({text: row.textContent, level: row.style.getPropertyValue('--level')}))
