// The button that applies held-back live changes floats over the list instead of sitting in its
// header, and is only offered while changes are waiting. It floats within the users section, which
// stays mounted once visited, so it must not linger over other sections. The list, its widgets and
// the button and its portal are real, over a store.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {UserList} from '~/app/home/body/users/userList'
import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {DEFAULT_PORTAL_CONTAINER_ID, PortalContainer, PortalContext} from '~/widget/portal'
import {stubFastListLayout} from '~test/fastListLayout.test.fixtures'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SECTION_PORTAL_CONTAINER_ID = 'usersSectionPortalContainer'

describe('applying held-back changes', () => {
    let root
    let mountPoint
    let restoreStore

    const render = props => {
        const store = createStore((state = {dimensions: {width: 1024, height: 768}}) => state)
        restoreStore = initStore(store)
        return act(() => root.render(
            <Provider store={store}>
                <EventShield>
                    <PortalContainer/>
                    <PortalContext id={SECTION_PORTAL_CONTAINER_ID}>
                        <PortalContainer id={SECTION_PORTAL_CONTAINER_ID}/>
                        <UserList users={[]} onSelect={() => {}} onUpdate={() => {}} {...props}/>
                    </PortalContext>
                </EventShield>
            </Provider>
        ))
    }

    const globalContainer = () => document.getElementById(DEFAULT_PORTAL_CONTAINER_ID)
    const sectionContainer = () => document.getElementById(SECTION_PORTAL_CONTAINER_ID)
    const updateButton = () => [...document.querySelectorAll('button')].find(button => button.querySelector('svg[data-icon="arrows-rotate"]'))
    const click = element => act(() => element.dispatchEvent(new MouseEvent('click', {bubbles: true})))

    beforeEach(() => {
        mountPoint = document.createElement('div')
        document.body.appendChild(mountPoint)
        root = createRoot(mountPoint)
    })

    afterEach(() => {
        act(() => root.unmount())
        mountPoint.remove()
        restoreStore()
    })

    it('floats the update button over the users section while changes are waiting', () => {
        const onUpdate = vi.fn()
        render({updatePending: true, onUpdate})

        click(updateButton())

        expect(sectionContainer().contains(updateButton())).toBe(true)
        expect(globalContainer().contains(updateButton())).toBe(false)
        expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    it('offers no update button while nothing is waiting', () => {
        render({updatePending: false})

        expect(updateButton()).toBeUndefined()
    })
})

describe('the search box of Users', () => {
    let root

    const render = () => {
        root = guiRoot()
        root.render(
            <PortalContext id={SECTION_PORTAL_CONTAINER_ID}>
                <PortalContainer id={SECTION_PORTAL_CONTAINER_ID}/>
                <UserList users={[user('alice'), user('bob')]} onSelect={() => {}} onUpdate={() => {}}/>
            </PortalContext>
        )
    }

    const searchInput = () => root.container.querySelector('input[placeholder="users.filter.search.placeholder"]')

    const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

    const user = username => ({
        username,
        name: username,
        status: 'ACTIVE',
        updateTime: '2026-01-01T00:00:00Z',
        activity: {},
        quota: {
            budget: {instanceSpending: 1, storageSpending: 1, storageQuota: 1},
            current: {instanceSpending: 0, storageSpending: 0, storageQuota: 0}
        }
    })

    stubFastListLayout()

    afterEach(() => root.dispose())

    it('takes a character typed while no text field has focus', () => {
        render()
        act(() => searchInput().blur())

        press('b')

        expect(searchInput().value).toBe('b')
        expect(document.activeElement).toBe(searchInput())
    })
})
