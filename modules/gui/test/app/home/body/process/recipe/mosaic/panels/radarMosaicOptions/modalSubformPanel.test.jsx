import {act, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, expect, it, vi} from 'vitest'

import {assetProcessing, effectiveSettings} from '#sepal/recipe/changeAlerts/processing'
import {modalSubformPanel as historicalSubformPanel} from '~/app/home/body/process/recipe/baytsHistorical/panels/options/modalSubformPanel'
import {presentProcessingInputs, preserveProcessingCopies} from '~/app/home/body/process/recipe/changeAlerts/processingSettings'
import {modalSubformPanel} from '~/app/home/body/process/recipe/mosaic/panels/radarMosaicOptions/modalSubformPanel'
import {initStore} from '~/store'
import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {FormField} from '~/widget/form/property'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The details of the radar options, in a modal panel over the real form, panel and activation: the draft keeps what its
// owner changes under it and what the user edited, and what is applied or cancelled reaches the saved processing
// without the values the reference owns.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

stubMessages(key => key)

const PANEL = 'radar-details'

const detailsFor = factory => factory({
    id: PANEL, fields: {kernelSize: new FormField(), sigma: new FormField()},
    toTitle: () => '', toClassName: () => ''
})(({inputs}) => Object.entries(inputs).map(([name, input]) => <input key={name} aria-label={name}
    value={input.value ?? ''} disabled={input.presentation?.(name).disabled}
    onChange={event => input.set(Number(event.target.value))}/>))

const INITIAL = {kernelSize: 17, sigma: 0.9}
let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

const open = async ({recorded = true, factory = modalSubformPanel} = {}) => {
    const Details = detailsFor(factory)
    const saved = vi.fn()
    let refresh
    const Parent = () => {
        const [options, setOptions] = useState(INITIAL)
        const [kernelSize, setKernelSize] = useState(5)
        refresh = setKernelSize
        const settings = effectiveSettings({options}, assetProcessing(recorded ? {recipe_options: JSON.stringify({kernelSize})} : {}))
        const inputs = Object.fromEntries(Object.entries(options).map(([name, value]) => [name, {
            name, value, set: next => setOptions(previous => ({...previous, [name]: next}))
        }]))
        const presented = presentProcessingInputs(settings)(inputs, model => model)
        return <>
            <Details inputsToUpdate={presented}/>
            <output>{JSON.stringify(options)}</output>
            <button onClick={() => saved(preserveProcessingCopies(settings)(options, INITIAL))}>Save processing</button>
        </>
    }
    const store = createStore((state = {dimensions: {width: 1024, height: 768}}, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <ActivationContext id='root'>
                    <PortalContainer/>
                    <Parent/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
    await act(async () => expect(activateIn(['activation', 'contexts', 'root'], PANEL)).toBe(true))
    return {saved, refresh: value => act(async () => refresh(value))}
}

it.each(['Apply', 'Cancel'])('keeps a mixed-ownership draft through reference updates, then %s without saving reference copies', async action => {
    const {saved, refresh} = await open()
    expect(input('kernelSize').disabled).toBe(true)
    expect(input('kernelSize').value).toBe('5')
    expect(input('sigma').disabled).toBe(false)
    await change('sigma', 0.7)
    await refresh(7)
    expect(input('kernelSize').value).toBe('7')
    expect(input('sigma').value).toBe('0.7')
    expect(JSON.parse(container.querySelector('output').textContent)).toEqual(INITIAL)
    await click(`button.${action.toLowerCase()}`)
    await click('Save processing')
    expect(saved).toHaveBeenCalledWith({kernelSize: INITIAL.kernelSize, sigma: action === 'Apply' ? 0.7 : INITIAL.sigma})
})

it('keeps ordinary radar details editable and applies both values', async () => {
    const {saved} = await open({recorded: false})
    expect(input('kernelSize').disabled).toBe(false)
    await change('kernelSize', 7)
    await change('sigma', 0.7)
    await click('button.apply')
    await click('Save processing')
    expect(saved).toHaveBeenCalledWith({kernelSize: 7, sigma: 0.7})
})

it.each([
    ['radar', modalSubformPanel],
    ['historical', historicalSubformPanel]
])('keeps untouched %s details clean when reference-owned values update', async (_name, factory) => {
    const {saved, refresh} = await open({factory})
    expect(button('button.apply')).toBeUndefined()
    await refresh(7)
    expect(input('kernelSize').value).toBe('7')
    expect(input('kernelSize').disabled).toBe(true)
    expect(button('button.apply')).toBeUndefined()
    await click('button.close')
    await click('Save processing')
    expect(saved).toHaveBeenCalledWith(INITIAL)
})

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)
const input = name => document.querySelector(`input[aria-label="${name}"]`)
const change = (name, value) => act(async () => {
    const element = input(name)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value))
    element.dispatchEvent(new Event('input', {bubbles: true}))
})
const click = label => act(async () => button(label).click())
