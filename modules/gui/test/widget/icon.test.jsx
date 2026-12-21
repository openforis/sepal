import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {currentStore, initStore} from '~/store'
import {Icon} from '~/widget/icon'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('Icon', () => {
    let unmount, previousStore

    const render = props => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        unmount = () => {
            act(() => root.unmount())
            container.remove()
        }
        act(() => root.render(<Icon name='check' {...props}/>))
        return container.querySelector('svg').classList
    }

    beforeEach(() => {
        previousStore = currentStore()
        initStore(createStore(() => ({dimensions: {width: 1024, height: 768}})))
    })

    afterEach(() => {
        unmount?.()
        initStore(previousStore)
    })

    it('is as wide as its own glyph', () => {
        expect(render()).toContain('fa-width-auto')
    })

    it('takes a fixed width when asked to', () => {
        const classes = render({attributes: {fixedWidth: true}})
        expect(classes).toContain('fa-fw')
        expect(classes).not.toContain('fa-width-auto')
    })
})
