import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {withActivatable} from '~/widget/activation/activatable'
import {ActivationContext} from '~/widget/activation/activationContext'
import {withActivators} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {FormButtons} from '~/widget/form/buttons'
import {withForm} from '~/widget/form/form'
import {FormPanel} from '~/widget/form/panel'
import {FormPanelButtons} from '~/widget/form/panelButtons'
import {FormField} from '~/widget/form/property'
import {PanelContent} from '~/widget/panel/panelContent'
import {PanelWizard} from '~/widget/panelWizard'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// A panel the wizard is walking through is a step in a sequence, and its buttons say so: Next and Done, not
// Apply. Submitting it from the keyboard has to mean the same thing, and going back has to stay possible
// while what the panel holds cannot be committed.
//
// The wizard is the real one, walking the panel under test and stand-in steps, over a real form.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const PANEL = 'panel-under-test'
const BEFORE = 'step-before'
const AFTER = 'step-after'

describe('submitting a panel the wizard is walking through', () => {
    it('takes the wizard to the next step', async () => {
        await open({wizard: [BEFORE, PANEL, AFTER]})
        await choose(VALID)

        await submitForm()

        expect(openStep()).toBe(AFTER)
        expect(applied).toEqual([{choice: VALID}])
    })

    it('finishes the wizard when there is no next step', async () => {
        await open({wizard: [BEFORE, PANEL]})
        await choose(VALID)

        await submitForm()

        expect(done).toHaveBeenCalledTimes(1)
        expect(applied).toEqual([{choice: VALID}])
    })

    it('neither applies nor moves on while what it holds is invalid', async () => {
        await open({wizard: [BEFORE, PANEL, AFTER]})
        await choose(INVALID)

        await submitForm()

        expect(openStep()).toBe(PANEL)
        expect(applied).toEqual([])
    })
})

describe('going back from a panel the wizard is walking through', () => {
    it('applies what it holds', async () => {
        await open({wizard: [BEFORE, PANEL, AFTER]})
        await choose(VALID)

        await click('button.back')

        expect(openStep()).toBe(BEFORE)
        expect(applied).toEqual([{choice: VALID}])
    })

    // The button is offered whenever there is a panel behind this one, and it is the way out of a step that
    // cannot be completed. Refusing to navigate would leave it enabled and inert.
    it('still goes back when what it holds is invalid, applying nothing', async () => {
        await open({wizard: [BEFORE, PANEL, AFTER]})
        await choose(INVALID)

        await click('button.back')

        expect(openStep()).toBe(BEFORE)
        expect(applied).toEqual([])
    })
})

describe('submitting a panel outside a wizard', () => {
    it('applies it', async () => {
        await open()
        await choose(VALID)

        await submitForm()

        expect(applied).toEqual([{choice: VALID}])
    })

    // A wizard may be running over other panels, and this one then offers Apply, not Next.
    it('applies a panel the running wizard does not include', async () => {
        await open({wizard: [BEFORE, AFTER], current: BEFORE})
        await choose(VALID)

        await submitForm()

        expect(openStep()).toBe(BEFORE)
        expect(applied).toEqual([{choice: VALID}])
    })
})

// An owner may refuse what is submitted as the session then stands, however it is submitted.
describe('submitting a panel its owner does not accept', () => {
    it('applies nothing and stays open', async () => {
        const accepts = vi.fn(() => false)
        await open(undefined, {accepts})
        await choose(VALID)

        await submitForm()

        expect(accepts).toHaveBeenCalledWith({choice: VALID})
        expect(applied).toEqual([])
        expect(closed).toEqual(0)
    })

    it('applies and closes once it accepts it', async () => {
        await open(undefined, {accepts: () => true})
        await choose(VALID)

        await submitForm()

        expect(applied).toEqual([{choice: VALID}])
        expect(closed).toEqual(1)
    })
})

describe('pressing Escape in a panel outside a wizard', () => {
    it.each([
        ['unedited', INITIAL],
        ['edited', VALID]
    ])('cancels an %s panel', async (_state, choice) => {
        await open()
        await choose(choice)

        await pressEscape()

        expect(cancelled).toEqual(1)
    })

    // Content such as a filter box can take over Escape, so clearing it does not close the panel.
    it.each([
        ['unedited', INITIAL],
        ['edited', VALID]
    ])('leaves an %s panel open while its Escape is disabled', async (_state, choice) => {
        await open(undefined, {disabledEscape: true})
        await choose(choice)

        await pressEscape()

        expect(cancelled).toEqual(0)
    })
})

const INITIAL = 'initial'
const VALID = 'valid'
const INVALID = 'invalid'

const fields = {
    choice: new FormField().predicate(choice => choice !== INVALID, 'choice.invalid')
}

const Harness = withForm({fields})(({form, inputs, disabledEscape, accepts}) =>
    <FormPanel
        id={PANEL}
        placement='inline'
        form={form}
        accepts={accepts}
        onApply={values => applied.push(values)}
        onCancel={() => cancelled++}
        onClose={() => closed++}>
        <PanelContent>
            <FormButtons
                input={inputs.choice}
                options={[INITIAL, VALID, INVALID].map(value => ({value, label: value}))}/>
        </PanelContent>
        <FormPanelButtons disabledEscape={disabledEscape}/>
    </FormPanel>
)

// A step of the wizard, shown while it is the open one.
const Step = withActivatable({id: ({id}) => id, policy: () => ({_: 'allow'}), alwaysAllow: true})(
    ({id}) => <span data-step={id}/>
)

// Hands the test the activation of the steps, to open the one the wizard starts from.
const Steps = withActivators()(({activator}) => {
    activation = activator.activatables
    return null
})

const choose = value => click(value)

const click = label => act(async () => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent === label)
    expect(button, `no ${label} button`).toBeDefined()
    button.click()
})

const pressEscape = () => act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
})

const submitForm = () => act(async () => {
    const form = document.querySelector('form')
    expect(form, 'the panel has no form to submit').toBeDefined()
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', {cancelable: true}))
})

const openStep = () => document.querySelector('[data-step]')?.dataset.step

let root, container, store, restoreStore, activation, applied, cancelled, closed, done

beforeEach(() => {
    applied = []
    cancelled = 0
    closed = 0
    done = vi.fn()
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

// The panel under test, in the wizard walking `wizard` when it is given, else outside any. The wizard starts from
// `current`, which is the panel unless told otherwise.
const open = async (steps, {disabledEscape, accepts} = {}) => {
    store = createStore((state = {dimensions: {width: 1024, height: 768}}, action) =>
        action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const panel = <Harness values={{choice: INITIAL}} disabledEscape={disabledEscape} accepts={accepts}/>
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <ActivationContext id='root'>
                    {steps ? walked(steps, panel) : panel}
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
    if (steps) {
        await startAt(steps.current || PANEL, steps.wizard)
    }
}

const walked = ({wizard}, panel) =>
    <PanelWizard panels={wizard} initialized={false} onDone={done}>
        <Steps/>
        {[...new Set([...wizard, PANEL])].map(id => <Step key={id} id={id}/>)}
        {panel}
    </PanelWizard>

// The wizard opens its first step by itself; the test moves it to the one it means to start from.
const startAt = async (id, wizard) => {
    await act(async () => {
        wizard.filter(step => step !== id).forEach(step => activation[step]?.active && activation[step].deactivate())
        activation[id]?.activate()
    })
}
