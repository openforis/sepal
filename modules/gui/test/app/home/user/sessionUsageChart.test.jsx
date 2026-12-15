// The chart under a session in the session list. Dygraph draws on a canvas jsdom cannot serve, and
// the resize detector needs layout, so both are stood in for at their module boundary: what is under
// test is what the chart fetches and what it hands the graph.

import {act, useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {NEVER, of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {SessionUsageChart} from '~/app/home/user/sessionUsageChart'
import * as elementResizeDetector from '~/widget/elementResizeDetector'
import * as graph from '~/widget/graph'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

const sessionUsage$ = vi.fn()

stubPanelApi(() => ({sessions: {sessionUsage$: session => sessionUsage$(session)}}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let graphs, root, container, spies

describe('the session usage chart', () => {
    const render = session => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        act(() => root.render(<SessionUsageChart session={session}/>))
        return container
    }

    const lastGraph = () => graphs[graphs.length - 1]

    beforeEach(() => {
        graphs = []
        spies = [
            vi.spyOn(elementResizeDetector, 'ElementResizeDetector').mockImplementation(({children, onResize}) => {
                useEffect(() => onResize({width: 300}), [onResize])
                return children
            }),
            vi.spyOn(graph, 'Graph').mockImplementation(props => {
                graphs.push(props)
                return <div className='graph'/>
            })
        ]
        vi.useFakeTimers()
        sessionUsage$.mockReset()
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        vi.useRealTimers()
        spies.forEach(spy => spy.mockRestore())
    })

    it('fetches the usage of the session it is under', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))
        const session = aSession()

        render(session)

        expect(sessionUsage$).toHaveBeenCalledWith(session)
    })

    it('plots CPU and RAM over time, keyed by the strip\'s labels', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))

        const container = render(aSession())

        expect(lastGraph().data).toEqual([
            [new Date(SAMPLES[0].time), 10, 20],
            [new Date(SAMPLES[1].time), 30, 40]
        ])
        expect(keys(container)).toEqual([CPU, RAM])
    })

    it('plots GPU too on a GPU instance', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))

        const container = render(aSession({instanceType: {gpuCount: 1}}))

        expect(lastGraph().data[0]).toEqual([new Date(SAMPLES[0].time), 10, 20, 50])
        expect(keys(container)).toEqual([CPU, RAM, GPU])
    })

    it('plots VRAM too when the GPU memory was measured', () => {
        sessionUsage$.mockReturnValue(of({samples: VRAM_SAMPLES}))

        const container = render(aSession({instanceType: {gpuCount: 1}}))

        expect(lastGraph().data[0]).toEqual([new Date(VRAM_SAMPLES[0].time), 10, 20, 50, 25])
        expect(keys(container)).toEqual([CPU, RAM, GPU, VRAM])
    })

    it('leaves VRAM out when the GPU memory was not measured', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))

        const container = render(aSession({instanceType: {gpuCount: 1}}))

        expect(keys(container)).toEqual([CPU, RAM, GPU])
    })

    it('draws VRAM in a colour of its own', () => {
        sessionUsage$.mockReturnValue(of({samples: VRAM_SAMPLES}))

        render(aSession({instanceType: {gpuCount: 1}}))

        const seriesColors = ['cpu', 'ram', 'gpu', 'vram'].map(key => lastGraph().series[key].color)
        expect(new Set(seriesColors).size).toBe(4)
    })

    it('draws each series in the colour of its key', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))

        const container = render(aSession({instanceType: {gpuCount: 1}}))

        const keyColors = [...container.querySelectorAll('button')].map(({style}) => style.getPropertyValue('--color'))
        const seriesColors = ['cpu', 'ram', 'gpu'].map(key => lastGraph().series[key].color)
        expect(seriesColors).toEqual(keyColors)
        expect(new Set(seriesColors).size).toBe(3)
    })

    it('hides a line when its key is clicked, and shows it again on a second click', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))
        const container = render(aSession({instanceType: {gpuCount: 1}}))
        expect(lastGraph().visibility).toEqual([true, true, true])

        act(() => key(container, RAM).click())
        expect(lastGraph().visibility).toEqual([true, false, true])
        expect(key(container, RAM).getAttribute('aria-pressed')).toBe('false')

        act(() => key(container, RAM).click())
        expect(lastGraph().visibility).toEqual([true, true, true])
        expect(key(container, RAM).getAttribute('aria-pressed')).toBe('true')
    })

    it('keeps a hidden line hidden as new samples arrive', () => {
        sessionUsage$
            .mockReturnValueOnce(of({samples: SAMPLES}))
            .mockReturnValueOnce(of({samples: [...SAMPLES, NEXT_SAMPLE]}))
        const container = render(aSession())
        act(() => key(container, CPU).click())

        act(() => vi.advanceTimersByTime(60000))

        expect(lastGraph().data).toHaveLength(3)
        expect(lastGraph().visibility).toEqual([false, true])
    })

    it('spans from the session\'s start to its latest sample, on a fixed percentage scale', () => {
        sessionUsage$.mockReturnValue(of({samples: SAMPLES}))
        const session = aSession()

        render(session)

        expect(lastGraph().dateWindow).toEqual([new Date(session.creationTime).getTime(), new Date(SAMPLES[1].time).getTime()])
        expect(lastGraph().valueRange).toEqual([0, 100])
    })

    it('shows nothing until there are two samples to join', () => {
        sessionUsage$.mockReturnValue(of({samples: [SAMPLES[0]]}))

        const container = render(aSession())

        expect(container.innerHTML).toBe('')
    })

    it('shows nothing while the first samples are loading', () => {
        sessionUsage$.mockReturnValue(NEVER)

        const container = render(aSession())

        expect(container.innerHTML).toBe('')
    })

    it('picks up new samples every minute', () => {
        sessionUsage$
            .mockReturnValueOnce(of({samples: SAMPLES}))
            .mockReturnValueOnce(of({samples: [...SAMPLES, NEXT_SAMPLE]}))
        render(aSession())

        act(() => vi.advanceTimersByTime(60000))

        expect(lastGraph().data).toHaveLength(3)
    })

    it('keeps the chart it has when a refresh fails', () => {
        sessionUsage$
            .mockReturnValueOnce(of({samples: SAMPLES}))
            .mockReturnValueOnce(throwError(() => new Error('down')))
            .mockReturnValueOnce(of({samples: [...SAMPLES, NEXT_SAMPLE]}))
        const container = render(aSession())

        act(() => vi.advanceTimersByTime(60000))
        expect(lastGraph().data).toHaveLength(2)
        expect(keys(container)).toEqual([CPU, RAM])

        act(() => vi.advanceTimersByTime(60000))
        expect(lastGraph().data).toHaveLength(3)
    })
})

const CPU = 'user.userSession.usage.cpu'
const RAM = 'user.userSession.usage.ram'
const GPU = 'user.userSession.usage.gpu'
const VRAM = 'user.userSession.usage.vram'

const keys = container => [...container.querySelectorAll('button')].map(({textContent}) => textContent)

const key = (container, label) => [...container.querySelectorAll('button')].find(({textContent}) => textContent === label)

const aSession = overrides => ({
    id: 's1',
    path: 'sessions/session/s1',
    creationTime: '2026-08-17T07:00:00.000Z',
    instanceType: {gpuCount: 0},
    ...overrides
})

const SAMPLES = [
    {time: '2026-08-17T07:01:00.000Z', cpuPct: 10, ramPct: 20, gpuPct: 50, netBytesPerS: 100},
    {time: '2026-08-17T07:02:00.000Z', cpuPct: 30, ramPct: 40, gpuPct: 60, netBytesPerS: 200}
]

const NEXT_SAMPLE = {time: '2026-08-17T07:03:00.000Z', cpuPct: 50, ramPct: 60, gpuPct: 70, netBytesPerS: 300}

const VRAM_SAMPLES = SAMPLES.map((sample, i) => ({...sample, gpuRamPct: [25, 35][i]}))
