import {act, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {FormCombo} from '~/widget/form/combo'
import {FormContext} from '~/widget/form/context'
import {withForm} from '~/widget/form/form'
import {withInputFeedback} from '~/widget/form/inputFeedback'
import {FormField} from '~/widget/form/property'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {hoveredTooltipLines} from './feedbackTooltip.test.fixtures'

// A form combo over a real form, told about its input through the form it is in.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, input, store, restoreStore

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    vi.useRealTimers()
})

describe('an input told about beyond its own constraints', () => {
    it('shows errors before warnings, retaining the warning and feedback buttons through repair', () => {
        const warning = ['Chart: no magnitude']
        const buttons = [<button key='refresh'>Refresh</button>]
        show({told: {error: 'Not in the reference', warning, buttons}})

        expect(said('error')).toEqual(['Not in the reference'])
        expect(said('warning')).toEqual([])
        expect(offersRefresh()).toBe(true)

        show({told: {warning, buttons}})

        expect(said('error')).toEqual([])
        expect(said('warning')).toEqual(warning)
        expect(offersRefresh()).toBe(true)
    })

    it('shows its own error first, then what it is told', () => {
        show({told: {error: 'Not in the reference'}})

        act(() => input.setInvalid('Required'))

        expect(said('error')).toEqual(['Required', 'Not in the reference'])
    })

    it('says once what it is told that its own error already says', () => {
        show({told: {error: 'Required'}})

        act(() => input.setInvalid('Required'))

        expect(said('error')).toEqual(['Required'])
    })

    it('explains a check it waits for in its label\'s tooltip, after the tooltip it was given', () => {
        show({told: {busy: 'Checking'}, tooltip: 'What a measure is'})

        expect(said('tooltip')).toEqual(['What a measure is', 'Checking'])
    })

    it('keeps what its label holds as a check starts and settles', () => {
        show({label: <Counter/>})
        act(() => container.querySelector('[data-counter]').click())

        show({label: <Counter/>, told: {busy: 'Checking'}})
        show({label: <Counter/>})

        expect(container.querySelector('[data-counter]').textContent).toBe('1')
    })

    it('holds the form back while blocked, asked at that moment, and not otherwise', () => {
        const blocked = {now: false}
        const form = show({blocked: () => blocked.now})
        expect(form().isInvalid()).toBe(false)

        blocked.now = true

        expect(form().isInvalid()).toBe(true)
    })
})

// Label content with state of its own.
const Counter = () => {
    const [count, setCount] = useState(0)
    return <button data-counter onClick={() => setCount(count + 1)}>{count}</button>
}

const Host = withForm({fields: {measure: new FormField()}})(({inputs, form: plainForm, told, blocked, label, tooltip, onForm}) => {
    input = inputs.measure
    const form = withInputFeedback(plainForm, {feedbackOf: name => name === 'measure' ? told : null, blocked})
    onForm(form)
    return (
        <FormContext form={form}>
            <FormCombo input={inputs.measure} label={label} tooltip={tooltip} options={[{value: 'ndvi', label: 'NDVI'}]}/>
        </FormContext>
    )
})

// Renders the combo, or renders it again with what it is now told; returns the form as last rendered.
const show = ({told = {}, blocked = () => false, label = 'Measure', tooltip} = {}) => {
    let form
    if (!root) {
        store = createStore(state => state, {dimensions: {width: 1024, height: 768}})
        restoreStore = initStore(store)
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    }
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <Host told={told} blocked={blocked} label={label} tooltip={tooltip} onForm={next => form = next}/>
            </EventShield>
        </Provider>
    ))
    return () => form
}

// What the combo's label says: its errors, warnings or tooltip, as the tooltip of the icon marking them.
const said = kind => {
    const icon = container.querySelector(`[data-feedback="${kind}"]`)
    return icon ? hoveredTooltipLines(icon) : []
}

const offersRefresh = () => [...container.querySelectorAll('button')].some(button => button.textContent === 'Refresh')
