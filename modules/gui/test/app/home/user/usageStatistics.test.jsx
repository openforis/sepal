// Whose usage the statistics show, and how, over the real store and widgets. The sessions gateway is the
// boundary; each month's per-instance-type breakdown is read the way a user does, by hovering the month.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {USAGE_COLORS} from '~/app/home/user/usageColors'
import {UsageStatistics} from '~/app/home/user/usageStatistics'
import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages((key, values) => key === 'user.userDetails.form.usage.avgMaxValue'
    ? `avg ${values.avg}%, max ${values.max}%`
    : key
)

const gateway = {usage$: vi.fn(), userUsage$: vi.fn(), globalUsage$: vi.fn()}

stubPanelApi(() => ({
    sessions: {
        usage$: () => gateway.usage$(),
        userUsage$: username => gateway.userUsage$(username),
        globalUsage$: () => gateway.globalUsage$()
    }
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000

let root, container, restoreStore

beforeEach(() => {
    gateway.usage$.mockReset().mockReturnValue(of(usage))
    gateway.userUsage$.mockReset().mockReturnValue(of(usage))
    gateway.globalUsage$.mockReset().mockReturnValue(of(usage))
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
})

describe('the usage statistics', () => {
    it('shows the current user their own usage when no user is named', () => {
        render()

        expect(gateway.usage$).toHaveBeenCalled()
        expect(gateway.userUsage$).not.toHaveBeenCalled()
    })

    it('shows the named user\'s usage', () => {
        render({username: 'bob'})

        expect(gateway.userUsage$).toHaveBeenCalledWith('bob')
        expect(gateway.usage$).not.toHaveBeenCalled()
    })

    it('shows every user\'s usage when global', () => {
        render({global: true})

        expect(gateway.globalUsage$).toHaveBeenCalled()
        expect(gateway.usage$).not.toHaveBeenCalled()
        expect(gateway.userUsage$).not.toHaveBeenCalled()
    })

    it('lists the totals of each month, as reported, under a heading for each column', () => {
        render()

        expect(headers()).toEqual([
            'user.userDetails.form.usage.month', 'user.userDetails.form.usage.hours', 'user.userDetails.form.usage.cost',
            'user.userSession.usage.cpu', 'user.userSession.usage.ram', 'user.userSession.usage.gpu',
            'user.userDetails.form.usage.network'
        ])
        expect(rows(container)).toEqual([
            ['Aug 2026', '12', '$ 3.20', 'avg 20%, max 90%', 'avg 40%, max 60%', NOT_AVAILABLE, '1.00 kB/s'],
            ['Jun 2026', '3', '$ 0.06', 'avg 5%, max 10%', 'avg 20%, max 30%', NOT_AVAILABLE, '—']
        ])
    })

    // By tag, as the user picks a type everywhere else; an untagged type by its name.
    it('shows a month\'s usage per instance type when it is hovered', () => {
        render()

        const breakdown = hovered(monthRow('Aug 2026'), tooltip => rows(tooltip))

        expect(breakdown).toEqual([
            ['t1', '10', '$ 0.20', 'avg 12%, max 96%', 'avg 35%, max 50%', NOT_AVAILABLE, '1.00 kB/s'],
            ['m3.medium', '2', '—', 'avg 50%, max 80%', 'avg 60%, max 70%', NOT_AVAILABLE, '—']
        ])
    })

    it('places the average and maximum of a metric along its line, in the colour of the metric', () => {
        render()
        const [cpu, ram] = monthRow('Aug 2026').querySelectorAll('[role=img]')
        const [average, maximum] = cpu.children

        expect(average.style.width).toBe('20%')
        expect(maximum.style.left).toBe('90%')
        expect(cpu.style.getPropertyValue('--color')).toBe(USAGE_COLORS.cpu)
        expect(ram.style.getPropertyValue('--color')).toBe(USAGE_COLORS.ram)
    })

    it('explains the line with an example of 40% average and 90% maximum', () => {
        render()

        const [text, example] = hovered(container.querySelector('[data-feedback="tooltip"]'), tooltip => [...tooltip.firstChild.children])
        const [average, maximum] = example.querySelector('[role=img]').children

        expect(text.textContent).toBe('user.userDetails.form.usage.meterExample')
        expect(example.textContent).toBe('user.userDetails.form.usage.meterExampleValues')
        expect(average.style.width).toBe('40%')
        expect(maximum.style.left).toBe('90%')
    })

    it('leaves the bare line for a metric that was not measured', () => {
        render()

        const gpu = monthRow('Aug 2026').querySelector(`[aria-label="${NOT_AVAILABLE}"]`)

        expect(gpu.style.getPropertyValue('--color')).toBe(USAGE_COLORS.gpu)
        expect(gpu.childElementCount).toBe(0)
    })

    it('shows the GPU usage of a month that has one', () => {
        const [month] = usage.months
        gateway.usage$.mockReturnValue(of({
            months: [{...month, overall: {...month.overall, gpu: metric(30, 70)}}]
        }))
        render()

        expect(rows(container)[0][5]).toBe('avg 30%, max 70%')
    })

    it('says so when nothing has been recorded', () => {
        gateway.usage$.mockReturnValue(of({months: []}))
        render()

        expect(container.textContent).toContain('user.userDetails.form.usage.noData')
        expect(container.querySelector('table')).toBeNull()
    })

    it('says so when the usage cannot be loaded', () => {
        gateway.usage$.mockReturnValue(throwError(() => new Error('down')))
        render()

        expect(container.textContent).toContain('user.userDetails.form.usage.error')
        expect(container.querySelector('table')).toBeNull()
    })
})

const NOT_AVAILABLE = 'user.userDetails.form.usage.notAvailable'

const render = props => {
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}}, action) => action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <UsageStatistics {...props}/>
            </EventShield>
        </Provider>
    ))
}

const metric = (avg, max) => ({avg, max})

const usage = {
    months: [{
        month: '2026-08',
        overall: {hours: 12, cost: 3.2, cpu: metric(20, 90), ram: metric(40, 60), gpu: null, netBytesPerS: 1000},
        byInstanceType: [
            {name: 't3a.small', tag: 't1', hours: 10, cost: 0.2, cpu: metric(12.4, 96), ram: metric(35, 50), gpu: null, netBytesPerS: 1000},
            {name: 'm3.medium', tag: null, hours: 2, cost: null, cpu: metric(50, 80), ram: metric(60, 70), gpu: null, netBytesPerS: null}
        ]
    }, {
        month: '2026-06',
        overall: {hours: 3, cost: 0.06, cpu: metric(5, 10), ram: metric(20, 30), gpu: null, netBytesPerS: null},
        byInstanceType: [
            {name: 't3a.small', tag: 't1', hours: 3, cost: 0.06, cpu: metric(5, 10), ram: metric(20, 30), gpu: null, netBytesPerS: null}
        ]
    }]
}

const rows = element => [...element.querySelector('table').querySelectorAll(':scope > tbody > tr')]
    .map(row => [...row.querySelectorAll('td')].map(cell =>
        cell.querySelector('[role=img]')?.getAttribute('aria-label') ?? cell.textContent
    ))

const headers = () => [...container.querySelectorAll('th')].map(({textContent}) => textContent)

const monthRow = month => [...container.querySelectorAll('tbody > tr')].find(row => row.firstChild.textContent === month)

// What the tooltip of `element` shows while it is hovered, read by `read`.
const hovered = (element, read) => {
    vi.useFakeTimers()
    try {
        act(() => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        const result = read(document.querySelector('.rc-tooltip:not(.rc-tooltip-hidden) .rc-tooltip-inner'))
        act(() => element.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS))
        return result
    } finally {
        vi.useRealTimers()
    }
}
