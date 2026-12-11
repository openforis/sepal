import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {UserDetails} from '~/app/home/body/users/userDetails'
import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {typeInto} from '~test/accountsInteraction.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// What the user details form lets an admin change, over the real form, panel and inputs.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

describe('the user details form', () => {
    it('lets the details and role be edited, not the username or budget', async () => {
        await render(aUser())

        expect(editable()).toEqual(['email', 'intendedUse', 'name', 'organization', 'user.role.admin', 'user.role.user'])
    })

    it('hands the edited details to the save, for the user they belong to', async () => {
        const user = aUser()
        const onSave = vi.fn()
        await render(user, {onSave})

        await act(async () => typeInto(field('name'), 'Renamed'))
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({id: user.id, revision: user.revision, name: 'Renamed'}))
    })
})

describe('a locked user details form', () => {
    it('cannot be edited', async () => {
        await render(aUser(), {locked: true})

        expect(editable()).toEqual([])
    })
})

const render = async (userDetails, props = {}) => {
    const store = createStore((state = {dimensions: {width: 1024, height: 768}, users: {users: []}}, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <UserDetails userDetails={userDetails} onCancel={() => {}} onSave={() => {}} {...props}/>
            </EventShield>
        </Provider>
    ))
}

const aUser = () => ({
    id: 1,
    revision: 1,
    username: 'bob',
    name: 'A User',
    email: 'bob@example.org',
    organization: 'FAO',
    status: 'ACTIVE',
    quota: {budget: {instanceSpending: 1, storageSpending: 1, storageQuota: 1}}
})

const editable = () => [
    ...[...document.querySelectorAll('input, textarea')].filter(input => !input.disabled).map(input => input.name),
    ...[...document.querySelectorAll('button')].filter(button => !button.disabled && button.textContent.startsWith('user.role.')).map(button => button.textContent)
].sort()

const field = name => document.querySelector(`[name="${name}"]`)

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)
