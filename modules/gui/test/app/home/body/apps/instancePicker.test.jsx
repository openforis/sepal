// What the instance picker offers, with and without an app to place, over the real panel, combo, store and
// instance rules. Only the user service answers from here.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {InstancePicker} from '~/app/home/body/apps/instancePicker'
import {initStore} from '~/store'
import lookStyles from '~/style/look.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'
import {hoveredTooltipLines} from '~test/widget/form/feedbackTooltip.test.fixtures'

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const T3 = {id: 'T3aSmall', name: 't3a.small', tag: 't1', cpuCount: 1, ramGiB: 2, hourlyCost: 0.0204, gpuCount: 0}
const M6 = {id: 'M6aXlarge', name: 'm6a.xlarge', tag: 'm4', cpuCount: 4, ramGiB: 16, hourlyCost: 0.1926, gpuCount: 0}

let report
let instanceTypeAdvice

stubPanelApi(() => ({
    user: {loadCurrentUserReport$: () => of(report)},
    sessions: {instanceTypeAdvice$: requirements => instanceTypeAdvice(requirements)}
}))

const LANGUAGE_KEY = 'sepal:language'

let root, container, restoreStore, storedLanguage

beforeEach(() => {
    storedLanguage = localStorage.getItem(LANGUAGE_KEY)
    localStorage.setItem(LANGUAGE_KEY, 'en')
    report = {sessions: [], instanceTypes: [M6, T3]}
    instanceTypeAdvice = vi.fn(() => of({advice: []}))
    vi.useFakeTimers()
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
    storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
})

describe('the instance picker', () => {
    const s1 = {id: 's1', name: 'humble-robin', instanceType: M6, apps: []}
    const s2 = {id: 's2', name: 'brave-otter', instanceType: T3, apps: []}
    const jupyter = {path: '/sandbox/jupyter', label: 'Jupyter', endpoint: 'jupyter'}

    describe('without an app', () => {
        it('offers only new instance types, preselecting the cheapest', () => {
            report = {sessions: [s1], instanceTypes: [M6, T3]}
            render({sessions: [s1]})

            expect(container.textContent).toContain('Start new instance')
            expect(selectedInstance()).toBe('t1')
            expect(offered()).toEqual(['New instance without SSD', 'm44 CPU · 16 GB · $0.19/h', 't11 CPU · 2 GB · $0.02/h'])
        })

        it('confirms the picked instance type', () => {
            const onConfirm = vi.fn()
            render({onConfirm})

            act(() => confirmButton().click())

            expect(onConfirm).toHaveBeenCalledWith({instanceType: T3.id})
        })
    })

    describe('for an app', () => {
        it('also offers the running instances, preselecting the first suitable one', () => {
            report = {sessions: [s1], instanceTypes: [M6, T3]}
            render({app: jupyter, sessions: [s1]})

            expect(container.textContent).toContain('Start Jupyter')
            expect(selectedInstance()).toBe('humble-robin - m4')
            expect(offered()).toEqual([
                'Running instances', 'humble-robinm4',
                'New instance without SSD', 'm44 CPU · 16 GB · $0.19/h', 't11 CPU · 2 GB · $0.02/h'
            ])
        })

        it('offers an instance started meanwhile', () => {
            render({app: jupyter, sessions: []})

            setSessions([s2])

            expect(offered().slice(0, 2)).toEqual(['Running instances', 'brave-ottert1'])
        })

        it('falls back to the default when the picked instance stops', () => {
            const onConfirm = vi.fn()
            render({app: jupyter, sessions: [s1, s2], onConfirm})
            pickOption('brave-ottert1')

            setSessions([s1])
            act(() => confirmButton().click())

            expect(onConfirm).toHaveBeenCalledWith({sessionId: s1.id})
        })
    })

    describe('for an app with requirements', () => {
        const big = {...jupyter, label: 'Big', requirements: {minRamGiB: 16, minCpuCount: 4}}

        beforeEach(() => {
            report = {sessions: [s2], instanceTypes: [M6, T3]}
        })

        it('dims the instances below the requirements and preselects one that meets them, without a warning', () => {
            render({app: big, sessions: [s2]})

            expect(selectedInstance()).toBe('m4')
            expect(dimmedOptions()).toEqual(['brave-ottert1', 't11 CPU · 2 GB · $0.02/h'])
            expect(warning()).toEqual([])
        })

        it('lets the user confirm an instance below the requirements, with a warning', () => {
            const onConfirm = vi.fn()
            render({app: big, sessions: [s2], onConfirm})

            pickOption('brave-ottert1')
            act(() => confirmButton().click())

            expect(warning()).toEqual(['This app recommends an instance with at least 4 CPU · 16 GB.'])
            expect(onConfirm).toHaveBeenCalledWith({sessionId: s2.id})
        })

        it('preselects as if there were no requirements, with a warning, when no instance meets them', () => {
            render({app: {...big, requirements: {minRamGiB: 4096}}, sessions: [s2]})

            expect(selectedInstance()).toBe('brave-otter - t1')
            expect(warning()).toEqual(['This app recommends an instance with at least 4096 GB.'])
        })
    })
})

describe('the advice from the user\'s recent sessions', () => {
    const M6_ADVICE = {instanceType: M6.id, suggestedType: T3.id, sessions: 5, peakCores: 0.1, peakRamGiB: 0.6}
    const HINT = 'Your last 5 sessions on m4 never needed more than 0.1 cores and 0.6 GB, so t1 would fit at $0.02/h instead of $0.19/h'

    beforeEach(() => {
        instanceTypeAdvice = vi.fn(() => of({advice: [M6_ADVICE]}))
    })

    it('hints the cheaper type for the selected one', () => {
        render({})

        pickOption('m44 CPU · 16 GB · $0.19/h')

        expect(container.textContent).toContain(HINT)
    })

    it('says nothing for a type without advice', () => {
        render({})

        expect(selectedInstance()).toBe('t1')
        expect(container.textContent).not.toContain('Your last')
    })

    it('selects the suggested type in one click', () => {
        const onConfirm = vi.fn()
        render({onConfirm})
        pickOption('m44 CPU · 16 GB · $0.19/h')

        act(() => useSuggestedButton().click())
        act(() => confirmButton().click())

        expect(onConfirm).toHaveBeenCalledWith({instanceType: T3.id})
    })

    it('says nothing for a running instance', () => {
        const s1 = {id: 's1', name: 'humble-robin', instanceType: M6, apps: []}
        report = {sessions: [s1], instanceTypes: [M6, T3]}
        render({app: {path: '/sandbox/jupyter', label: 'Jupyter', endpoint: 'jupyter'}, sessions: [s1]})

        expect(selectedInstance()).toBe('humble-robin - m4')
        expect(container.textContent).not.toContain('Your last')
    })

    it('asks with the app\'s requirements', () => {
        render({app: {path: '/sandbox/big', label: 'Big', endpoint: 'big', requirements: {minRamGiB: 16, minCpuCount: 4}}})

        expect(instanceTypeAdvice).toHaveBeenCalledWith({minRamGiB: 16, minCpuCount: 4, minGpuCount: 0})
    })

    it('still works without advice when asking for it fails', () => {
        instanceTypeAdvice = vi.fn(() => throwError(() => new Error('down')))
        const onConfirm = vi.fn()
        render({onConfirm})

        pickOption('m44 CPU · 16 GB · $0.19/h')
        act(() => confirmButton().click())

        expect(container.textContent).not.toContain('Your last')
        expect(onConfirm).toHaveBeenCalledWith({instanceType: M6.id})
    })
})

const render = ({app, sessions = [], onConfirm = vi.fn()}) => {
    const store = createStore((state = {dimensions: {width: 1280, height: 800}, user: {currentUserReport: {sessions}}}, action) =>
        action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <InstancePicker app={app} onConfirm={onConfirm} onCancel={vi.fn()}/>
            </EventShield>
        </Provider>
    ))
}

const setSessions = sessions => act(() => actionBuilder('SET_SESSIONS')
    .set('user.currentUserReport.sessions', sessions)
    .dispatch())

const warning = () => {
    const icon = container.querySelector('[data-feedback="warning"]')
    return icon ? hoveredTooltipLines(icon) : []
}

const selectedInstance = () => container.querySelector('input').placeholder

const openOptions = () => {
    if (!document.querySelector('[data-hook=option]')) {
        act(() => container.querySelector('[class*=inputContainer]').dispatchEvent(new MouseEvent('click', {bubbles: true})))
    }
}

// Section headings and option rows, in order.
const offered = () => {
    openOptions()
    return [...document.querySelectorAll('#defaultPortalContainer ul > li')].map(({textContent}) => textContent)
}

const optionRows = () => {
    openOptions()
    return [...document.querySelectorAll('#defaultPortalContainer [data-hook=option]')]
}

const dimmedOptions = () =>
    optionRows().filter(row => row.classList.contains(lookStyles.dimmed)).map(({textContent}) => textContent)

const pickOption = text => {
    const option = optionRows().find(({textContent}) => textContent === text)
    act(() => option.dispatchEvent(new MouseEvent('click', {bubbles: true})))
}

const useSuggestedButton = () =>
    [...container.querySelectorAll('button')].find(({textContent}) => textContent === 'Use t1')

const confirmButton = () =>
    [...document.querySelectorAll('button')].find(({textContent}) => textContent === 'Confirm')
