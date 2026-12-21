import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {UserAccount} from '~/app/home/body/users/userAccount'
import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {pressButton, typeInto} from '~test/accountsInteraction.test.fixtures'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// What the account panel lets an admin change, and which account actions it offers, over the real form, panel and
// inputs. Only the usage, activity and budget services answer from here, the first two
// never finishing.

stubMessages(key => key)

stubPanelApi(() => ({
    sessions: {userUsage$: () => NEVER},
    storage: {getUserEvents$: () => NEVER},
    user: {getBudgetHistory$: username => of([aBudgetChange({message: `More for ${username}`})])}
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CURRENT_USERNAME = 'admin'

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

describe('the account panel', () => {
    it('shows the user details', async () => {
        const user = aUser({username: 'bob'})

        await render(user)

        for (const value of [user.username, user.name, user.email, user.organization, user.intendedUse]) {
            expect(document.body.textContent).toContain(value)
        }
    })

    it('shows the budget history of the user', async () => {
        await render(aUser({username: 'bob'}))

        expect(document.body.textContent).toContain('More for bob')
    })

    it('lets only the budget be edited', async () => {
        await render(aUser({username: 'bob'}))

        expect(editableInputs()).toEqual(['instanceSpending', 'storageQuota', 'storageSpending'])
    })

    it('opens the user details from its footer', async () => {
        const onEditDetails = vi.fn()
        await render(aUser({username: 'bob'}), {onEditDetails})

        await act(async () => button('user.userAccount.editDetails.label').click())

        expect(onEditDetails).toHaveBeenCalled()
    })

    it('saves the edited budget for the user it belongs to', async () => {
        const onSave = vi.fn()
        await render(aUser({username: 'bob'}), {onSave})

        await act(async () => typeInto(input('instanceSpending'), '7'))
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({username: 'bob', instanceSpending: '7'}))
    })
})

describe('lock and unlock buttons', () => {
    it.each([
        {status: 'ACTIVE', label: 'user.userDetails.lock.label', user: 'another user', username: 'bob', disabled: false},
        {status: 'ACTIVE', label: 'user.userDetails.lock.label', user: 'the current user', username: CURRENT_USERNAME, disabled: true},
        {status: 'LOCKED', label: 'user.userDetails.unlock.label', user: 'another user', username: 'bob', disabled: false},
        {status: 'LOCKED', label: 'user.userDetails.unlock.label', user: 'the current user', username: CURRENT_USERNAME, disabled: true}
    ])('$label of $user is disabled: $disabled', async ({status, label, username, disabled}) => {
        await render(aUser({username, status}))

        expect(button(label).disabled).toBe(disabled)
    })

    it.each([
        {status: 'ACTIVE', label: 'user.userDetails.lock.label', handler: 'onLock'},
        {status: 'LOCKED', label: 'user.userDetails.unlock.label', handler: 'onUnlock'}
    ])('hands $handler the user once $label is confirmed', async ({status, label, handler}) => {
        const onAction = vi.fn()
        await render(aUser({username: 'bob', status}), {[handler]: onAction})

        await act(async () => pressButton(button(label)))
        expect(onAction).not.toHaveBeenCalled()
        await act(async () => button('widget.safetyButton.label').click())

        expect(onAction).toHaveBeenCalledWith('bob')
    })
})

describe('a locked account panel', () => {
    it('cannot be edited', async () => {
        await render(aUser({username: 'bob'}), {locked: true})

        expect(editableInputs()).toEqual([])
    })

    it('offers no account actions', async () => {
        await render(aUser({username: 'bob'}), {locked: true})

        expect(button('user.userAccount.editDetails.label').disabled).toBe(true)
        expect(button('user.userDetails.lock.label').disabled).toBe(true)
        expect(button('user.userDetails.resetPassword.label').disabled).toBe(true)
    })
})

const render = async (userDetails, props = {}) => {
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}, user: {currentUser: {username: CURRENT_USERNAME}}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <UserAccount
                    userDetails={userDetails}
                    onCancel={() => {}}
                    onEditDetails={() => {}}
                    onSave={() => {}}
                    onLock={() => {}}
                    onUnlock={() => {}}
                    {...props}
                />
            </EventShield>
        </Provider>
    ))
}

const input = name => document.querySelector(`input[name="${name}"]`)

const editableInputs = () => [...document.querySelectorAll('input')]
    .filter(input => input.name && !input.disabled && !input.readOnly)
    .map(input => input.name)
    .sort()

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

const aUser = ({username, status = 'ACTIVE'}) => ({
    id: 1,
    username,
    name: 'A User',
    email: `${username}@example.org`,
    organization: 'FAO',
    intendedUse: 'Mapping forests',
    activity: {event: 'ACTIVE'},
    status,
    quota: {budget: {instanceSpending: 1, storageSpending: 1, storageQuota: 1}}
})

const aBudgetChange = ({message}) => {
    const limits = {instanceSpending: 1, storageSpending: 1, storageQuota: 1}
    return {
        id: 'change-1', message, previous: limits, requested: limits, assigned: limits, closedBy: 'admin',
        creationTime: '2026-12-01T12:00:00.000Z', updateTime: '2026-12-02T12:00:00.000Z'
    }
}
