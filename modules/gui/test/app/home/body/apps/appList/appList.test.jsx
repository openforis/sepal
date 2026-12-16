// What the app list offers for retired, Google-account and over-budget apps, over the real store, list, tags, tooltips and details
// panel. The clock is the only thing faked.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {AppList} from '~/app/home/body/apps/appList/appList'
import {initStore} from '~/store'
import crudItemStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import listItemStyles from '~/widget/listItem.module.css'
import {PortalContainer} from '~/widget/portal'
import {stubFastListLayout} from '~test/fastListLayout.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'
import {hoveredTooltipLines} from '~test/widget/form/feedbackTooltip.test.fixtures'

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LANGUAGE_KEY = 'sepal:language'

let root, container, restoreStore, storedLanguage

beforeEach(() => {
    storedLanguage = localStorage.getItem(LANGUAGE_KEY)
    localStorage.setItem(LANGUAGE_KEY, 'en')
    vi.useFakeTimers()
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
    storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
})

describe('a retired app', () => {
    const retired = app({id: 'old', retiredOn: '2026-11-01', retirementReason: 'Replaced by the new one'})

    beforeEach(() => vi.setSystemTime(new Date('2026-11-12T10:00:00Z')))

    it('stays listed, dimmed, and says when it was retired', () => {
        render({apps: [retired]})

        expect(isDimmed(row(retired))).toBe(true)
        expect(tooltipOf(row(retired), 'Retired')).toEqual([
            'This app was retired on Nov 1, 2026 and can no longer be started. It will be removed from the list on Dec 31, 2026. Replaced by the new one'
        ])
    })

    it('does not start when clicked', () => {
        const onSelect = vi.fn()
        render({apps: [retired], onSelect})

        act(() => click(row(retired)))

        expect(onSelect).not.toHaveBeenCalled()
    })

    it('opens its information with the reason and the removal date', () => {
        render({apps: [retired]})

        act(() => infoButton(row(retired)).click())

        const details = document.body.textContent
        expect(details).toContain('Replaced by the new one')
        expect(details).toContain('It will be removed from the list on Dec 31, 2026.')
    })

    it('shows only its Retired tag, even when it needs a Google account and an instance-free start', () => {
        const retiredGoogleApp = app({id: 'old', retiredOn: '2026-11-01', googleAccountRequired: true, endpoint: 'docker'})
        render({apps: [retiredGoogleApp], googleAccount: false})

        const tags = row(retiredGoogleApp).textContent

        expect(tags).toContain('Retired')
        expect(tags).not.toContain('Google account')
        expect(tags).not.toContain('Instant')
    })

    it('leaves the list 60 days after its retirement date', () => {
        vi.setSystemTime(new Date('2026-12-31T00:00:00Z'))
        render({apps: [retired, app({id: 'current'})]})

        expect(listedIds()).toEqual(['current'])
    })
})

describe('an app that needs a Google account', () => {
    const googleApp = app({id: 'gee', googleAccountRequired: true})

    it('is listed dimmed for a user without a Google account, with no filter to reveal it', () => {
        render({apps: [googleApp], googleAccount: false})

        expect(listedIds()).toEqual(['gee'])
        expect(isDimmed(row(googleApp))).toBe(true)
        expect(container.textContent).not.toContain('Show unavailable')
    })

    it('is labelled as needing a Google account, with how to connect one', () => {
        render({apps: [googleApp], googleAccount: false})

        expect(row(googleApp).textContent).toContain('Google account')
        expect(tooltipOf(row(googleApp), 'Google account')).toEqual([
            'This app needs a Google account. To use it, connect your SEPAL account to your Google account.'
        ])
    })

    it('does not start for a user without a Google account', () => {
        const onSelect = vi.fn()
        render({apps: [googleApp], googleAccount: false, onSelect})

        act(() => click(row(googleApp)))

        expect(onSelect).not.toHaveBeenCalled()
    })

    it('starts for a user with a Google account', () => {
        const onSelect = vi.fn()
        render({apps: [googleApp], onSelect})

        act(() => click(row(googleApp)))

        expect(isDimmed(row(googleApp))).toBe(false)
        expect(row(googleApp).textContent).not.toContain('Google account')
        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({id: 'gee'}))
    })
})

describe('a user over budget', () => {
    const instanceApp = app({id: 'notebook'})
    const instantApp = app({id: 'planner', endpoint: 'docker'})

    it('cannot start an app that runs on an instance, and is told why', () => {
        const onSelect = vi.fn()
        render({apps: [instanceApp], budgetExceeded: true, onSelect})

        act(() => click(row(instanceApp)))

        expect(onSelect).not.toHaveBeenCalled()
        expect(isDimmed(row(instanceApp))).toBe(true)
        expect(tooltipOf(row(instanceApp), 'Over budget')).toEqual([
            'Your SEPAL budget is not sufficient for this functionality. Please request additional resources using the button highlighted below.'
        ])
    })

    it('still starts an app that needs no instance', () => {
        const onSelect = vi.fn()
        render({apps: [instantApp], budgetExceeded: true, onSelect})

        act(() => click(row(instantApp)))

        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({id: 'planner'}))
        expect(row(instantApp).textContent).toContain('Instant')
    })
})

describe('a running app', () => {
    const dockerApp = app({id: 'notebook', endpoint: 'docker'})

    it('is tagged Running instead of starting without an instance', () => {
        render({apps: [dockerApp], tabs: [{path: dockerApp.path}]})

        expect(row(dockerApp).textContent).toContain('Running')
        expect(row(dockerApp).textContent).not.toContain('Instant')
    })

    it('takes the user to its tab when Running is clicked, without starting another copy', () => {
        const runningTab = {id: 'notebook-tab', path: dockerApp.path}
        const onSelect = vi.fn()
        const onShowRunning = vi.fn()
        render({apps: [dockerApp], tabs: [runningTab], onSelect, onShowRunning})

        act(() => chip(dockerApp, 'Running').click())

        expect(onShowRunning).toHaveBeenCalledWith(runningTab)
        expect(onSelect).not.toHaveBeenCalled()
    })
})

describe('a tag other than Running', () => {
    it('is no button of its own, but still explains itself', () => {
        const dockerApp = app({id: 'notebook', endpoint: 'docker'})
        render({apps: [dockerApp]})

        expect(row(dockerApp).textContent).toContain('Instant')
        expect(row(dockerApp).textContent).not.toContain('Running')
        expect(chip(dockerApp, 'Instant')).toBeUndefined()
        expect(tooltipOf(row(dockerApp), 'Instant')).toEqual(['This app doesn\'t require a dedicated instance to run'])
    })
})

describe('app information', () => {
    it('shows the release date from the catalog', () => {
        const released = app({id: 'new', releasedOn: '2025-03-12'})
        render({apps: [released]})

        act(() => infoButton(row(released)).click())

        expect(document.body.textContent).toContain('Released Mar 12, 2025')
    })
})

describe('the search box of Apps', () => {
    stubFastListLayout()

    it('takes a character typed while no text field has focus', () => {
        render({apps: [app({id: 'alpha'}), app({id: 'beta'})]})
        act(() => searchInput().blur())

        press('a')

        expect(searchInput().value).toBe('a')
        expect(document.activeElement).toBe(searchInput())
    })
})

const render = ({apps, tabs = [], googleAccount = true, budgetExceeded = false, onSelect = vi.fn(), onShowRunning = vi.fn()}) => {
    const initialState = {
        dimensions: {width: 1280, height: 800},
        user: {currentUser: {username: 'alice', googleTokens: googleAccount ? {projectId: 'p'} : undefined}, budgetExceeded},
        apps: {list: apps, tabs, tags: []}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <AppList onSelect={onSelect} onShowRunning={onShowRunning}/>
            </EventShield>
        </Provider>
    ))
    return container
}
const app = fields => ({label: fields.id, path: `/apps/${fields.id}`, endpoint: 'jupyter', tags: [], ...fields})

const searchInput = () => container.querySelector('input')

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

const rows = () => [...container.querySelectorAll(`.${listItemStyles.verticalWrapper}`)]

const titleOf = element => element.querySelector(`.${crudItemStyles.title}`).textContent

const row = ({id}) => rows().find(element => titleOf(element) === id)

const listedIds = () => rows().map(titleOf)

const click = element => element.querySelector(`.${listItemStyles.main}`).click()

const chip = (listedApp, label) =>
    [...row(listedApp).querySelectorAll('button')].find(button => button.textContent === label)

const isDimmed = element => !!element.querySelector(`.${crudItemStyles.dimmed}`)

const tooltipOf = (element, label) => {
    const tag = [...element.querySelectorAll('*')].find(({children, textContent}) => !children.length && textContent === label)
    return hoveredTooltipLines(tag)
}

const infoButton = element =>
    [...element.querySelectorAll('button')].find(button => button.querySelector('[data-icon="circle-info"], [data-icon="info-circle"]'))
