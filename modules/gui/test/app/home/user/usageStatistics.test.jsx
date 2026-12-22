// Whose usage the statistics show, and how, over the real store and widgets. The sessions gateway is the
// boundary; each month's per-instance-type breakdown is read the way a user does, by clicking the month.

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
import {useLayoutBoxes} from '~test/widget/layout.test.fixtures'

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

// Popups align, and report it, only once elements have a size.
useLayoutBoxes()

const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000
// How long the pointer may be outside an open breakdown, crossing the gap between a row and the breakdown, say.
const POINTER_GRACE_MS = 250

let root, container, restoreStore, clipboardDescriptor

beforeEach(() => {
    gateway.usage$.mockReset().mockReturnValue(of(usage))
    gateway.userUsage$.mockReset().mockReturnValue(of(usage))
    gateway.globalUsage$.mockReset().mockReturnValue(of(globalUsage))
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
    if (clipboardDescriptor) {
        Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
        clipboardDescriptor = null
    }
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
    it('shows a month\'s usage per instance type when it is clicked', () => {
        render()

        clicked(monthRow('Aug 2026'))

        expect(rows(openBreakdown())).toEqual([
            ['t1', '10', '$ 0.20', 'avg 12%, max 96%', 'avg 35%, max 50%', NOT_AVAILABLE, '1.00 kB/s'],
            ['m3.medium', '2', '—', 'avg 50%, max 80%', 'avg 60%, max 70%', NOT_AVAILABLE, '—']
        ])
    })

    it('shows nothing more when a month is only hovered', () => {
        render()

        expect(hovered(monthRow('Aug 2026'), () => openBreakdown())).toBeNull()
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

describe('the global usage statistics', () => {
    it('keep a month\'s breakdown open once the month is clicked', () => {
        render({global: true})

        clicked(monthRow('Aug 2026'))
        left(monthRow('Aug 2026'))

        expect(rows(openBreakdown()).map(([type]) => type)).toEqual(['t1', 'm3.medium'])
    })

    it('list an instance type\'s top users under it when it is clicked in the open breakdown', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        clicked(typeRow('t1'))

        expect(rows(openBreakdown())).toEqual([
            ['t1', '10', '$ 0.20', 'avg 12%, max 96%', 'avg 35%, max 50%', NOT_AVAILABLE, '1.00 kB/s'],
            ['alice', '7', '$ 0.14', 'avg 30%, max 96%', 'avg 40%, max 50%', NOT_AVAILABLE, '1.00 kB/s'],
            ['bob', '3', '$ 0.06', 'avg 2%, max 5%', 'avg 20%, max 25%', NOT_AVAILABLE, '—'],
            ['m3.medium', '2', '—', 'avg 50%, max 80%', 'avg 60%, max 70%', NOT_AVAILABLE, '—']
        ])
    })

    it('hide an instance type\'s top users when it is clicked again', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))
        clicked(typeRow('t1'))

        clicked(typeRow('t1'))

        expect(breakdownLabels()).toEqual(['t1', 'm3.medium'])
    })

    it('list nothing under a type without top users', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        clicked(typeRow('m3.medium'))

        expect(breakdownLabels()).toEqual(['t1', 'm3.medium'])
    })

    it('copy a top user\'s username when it is clicked', () => {
        const writeText = stubClipboard()
        render({global: true})
        clicked(monthRow('Aug 2026'))
        clicked(typeRow('t1'))

        clicked(usernameLabel('alice'))

        expect(writeText).toHaveBeenCalledWith('alice')
    })

    it('show a breakdown again with no type expanded', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))
        clicked(typeRow('t1'))
        clicked(monthRow('Aug 2026'))

        clicked(monthRow('Aug 2026'))

        expect(breakdownLabels()).toEqual(['t1', 'm3.medium'])
    })

    it('close the open breakdown when the month is clicked again', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        clicked(monthRow('Aug 2026'))
        left(monthRow('Aug 2026'))

        expect(openBreakdown()).toBeNull()
    })

    it('close the open breakdown on a click elsewhere', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        clicked(headerCell('user.userDetails.form.usage.month'))
        left(monthRow('Aug 2026'))

        expect(openBreakdown()).toBeNull()
    })

    it('close the open breakdown once the pointer leaves it', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        pointerAwayFor(monthRow('Aug 2026'), headerCell('user.userDetails.form.usage.month'), POINTER_GRACE_MS)

        expect(openBreakdown()).toBeNull()
    })

    it('keep the breakdown open when the pointer is back within a moment', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        pointerAwayFor(monthRow('Aug 2026'), headerCell('user.userDetails.form.usage.month'), POINTER_GRACE_MS / 2)
        pointerAwayFor(headerCell('user.userDetails.form.usage.month'), openBreakdown(), POINTER_GRACE_MS)

        expect(openBreakdown()).not.toBeNull()
    })

    it('keep the breakdown open when its own edge is clicked', async () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))
        await aligned()

        clicked(openBreakdown())
        left(monthRow('Aug 2026'))

        expect(openBreakdown()).not.toBeNull()
    })

    it('close the open breakdown on Escape', () => {
        render({global: true})
        clicked(monthRow('Aug 2026'))

        act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})))
        left(monthRow('Aug 2026'))

        expect(openBreakdown()).toBeNull()
    })
})

describe('a single user\'s usage statistics', () => {
    it('list no users under an instance type that is clicked', () => {
        render()
        clicked(monthRow('Aug 2026'))

        clicked(typeRow('t1'))

        expect(breakdownLabels()).toEqual(['t1', 'm3.medium'])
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

const globalUsage = {
    months: usage.months.map(({byInstanceType, ...month}) => ({
        ...month,
        byInstanceType: byInstanceType.map(type => ({...type, topUsers: []}))
    }))
}
globalUsage.months[0].byInstanceType[0].topUsers = [
    {username: 'alice', hours: 7, cost: 0.14, cpu: metric(30, 96), ram: metric(40, 50), gpu: null, netBytesPerS: 1000},
    {username: 'bob', hours: 3, cost: 0.06, cpu: metric(2, 5), ram: metric(20, 25), gpu: null, netBytesPerS: null}
]

const rows = element => [...element.querySelector('table').querySelectorAll(':scope > tbody > tr')]
    .map(row => [...row.querySelectorAll('td')].map(cell =>
        cell.querySelector('[role=img]')?.getAttribute('aria-label') ?? cell.textContent
    ))

const headers = () => [...container.querySelectorAll('th')].map(({textContent}) => textContent)

const monthRow = month => [...container.querySelectorAll('tbody > tr')].find(row => row.firstChild.textContent === month)

const headerCell = label => [...container.querySelectorAll('th')].find(({textContent}) => textContent === label)

const typeRow = tag => [...openBreakdown().querySelectorAll('tbody > tr')].find(row => row.firstChild.textContent === tag)

// The open breakdown, the table by instance type; null when there is none.
const openBreakdown = () => [...document.querySelectorAll('table')]
    .find(table => table.querySelector('th')?.textContent === 'user.userDetails.form.usage.instanceType')
    ?.parentElement ?? null

const usernameLabel = username => [...openBreakdown().querySelectorAll('span')].find(span => span.textContent === username)

const stubClipboard = () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard') ?? {value: undefined, configurable: true}
    Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
    return writeText
}

const breakdownLabels = () => rows(openBreakdown()).map(([label]) => label)

const clicked = element => {
    vi.useFakeTimers()
    try {
        act(() => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        act(() => element.dispatchEvent(new MouseEvent('mousedown', {bubbles: true})))
        act(() => element.dispatchEvent(new MouseEvent('mouseup', {bubbles: true})))
        act(() => element.dispatchEvent(new MouseEvent('click', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    } finally {
        vi.useRealTimers()
    }
}

// jsdom has no elementsFromPoint, which the scrollable reads on every pointer move.
const pointerAwayFor = (from, to, ms) => {
    vi.useFakeTimers()
    document.elementsFromPoint = () => []
    try {
        act(() => from.dispatchEvent(new MouseEvent('mousemove', {bubbles: true})))
        act(() => vi.advanceTimersByTime(100))
        act(() => to.dispatchEvent(new MouseEvent('mousemove', {bubbles: true})))
        act(() => vi.advanceTimersByTime(ms))
    } finally {
        delete document.elementsFromPoint
        vi.useRealTimers()
    }
}

// A shown popup aligns, and reports where, in a microtask.
const aligned = () => act(async () => {})

const left = element => {
    vi.useFakeTimers()
    try {
        act(() => element.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS))
    } finally {
        vi.useRealTimers()
    }
}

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
