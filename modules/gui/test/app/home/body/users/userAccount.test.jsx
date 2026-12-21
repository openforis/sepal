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

let root, container, store, restoreStore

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

    it('flags no budget request while there is none', async () => {
        await render(aUser({username: 'bob'}))

        expect(document.body.textContent).toContain('user.userDetails.form.monthlyLimits.label')
        expect(document.body.textContent).not.toContain('user.userDetails.form.budgetUpdateRequest.label')
    })

    it('hints at the current limit in a cleared field', async () => {
        await render(aUser({username: 'bob', budget: {instanceSpending: 5, storageSpending: 6, storageQuota: 0}}))

        await act(async () => typeInto(input('instanceSpending'), ''))

        expect(input('instanceSpending').value).toBe('')
        expect(input('instanceSpending').placeholder).toBe('5')
        expect(input('storageQuota').placeholder).toBe('0')
    })

    it('keeps the current limit of a field left empty', async () => {
        const onSave = vi.fn()
        await render(aUser({username: 'bob', budget: {instanceSpending: 5, storageSpending: 6, storageQuota: 0}}), {onSave})

        await act(async () => typeInto(input('instanceSpending'), ''))
        await act(async () => typeInto(input('storageSpending'), '8'))
        await act(async () => typeInto(input('storageQuota'), ''))
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith({username: 'bob', instanceSpending: 5, storageSpending: '8', storageQuota: 0})
    })

    it('requires a limit the user has no current value for', async () => {
        const onSave = vi.fn()
        await render(aUser({username: 'bob', budget: {}}), {onSave})

        await act(async () => typeInto(input('instanceSpending'), '1'))
        await act(async () => typeInto(input('storageSpending'), '1'))

        expect(button('button.apply').disabled).toBe(true)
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

describe('a pending budget request', () => {
    const aRequestingUser = () => aUser({
        username: 'bob',
        budget: {instanceSpending: 5, storageSpending: 6, storageQuota: 7},
        budgetUpdateRequest: {message: 'More, please', instanceSpending: 50, storageSpending: 60, storageQuota: 70}
    })

    it('is flagged on the limits, which hold the current amounts above the requested ones', async () => {
        await render(aRequestingUser())

        expect(document.body.textContent).toContain(
            'user.userDetails.form.monthlyLimits.labeluser.userDetails.form.budgetUpdateRequest.labelMore, please'
        )
        expect(editableInputs()).toEqual(['instanceSpending', 'storageQuota', 'storageSpending'])
        expect(requestedLimit('instanceSpending')).toEqual({current: '5', requested: '50'})
        expect(requestedLimit('storageSpending')).toEqual({current: '6', requested: '60'})
        expect(requestedLimit('storageQuota')).toEqual({current: '7', requested: '70'})
    })

    it('saves the requested amounts accepted and the current ones of those declined', async () => {
        const onSave = vi.fn()
        await render(aRequestingUser(), {onSave})

        await decide('instanceSpending', {accept: true})
        await decide('storageSpending', {accept: false})
        await decide('storageQuota', {accept: true})
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith({username: 'bob', instanceSpending: 50, storageSpending: 6, storageQuota: 70})
    })

    it('takes a field left empty for the current amount, declining the requested one', async () => {
        const onSave = vi.fn()
        await render(aRequestingUser(), {onSave})

        await decide('instanceSpending', {accept: true})
        await decide('storageSpending', {accept: true})
        await act(async () => typeInto(input('storageQuota'), '20'))
        await act(async () => typeInto(input('storageQuota'), ''))
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith({username: 'bob', instanceSpending: 50, storageSpending: 60, storageQuota: 7})
    })

    it('saves an amount other than the requested one', async () => {
        const onSave = vi.fn()
        await render(aRequestingUser(), {onSave})

        await decide('instanceSpending', {accept: false})
        await decide('storageSpending', {accept: false})
        await act(async () => typeInto(input('storageQuota'), '20'))
        await act(async () => button('button.apply').click())

        expect(onSave).toHaveBeenCalledWith({username: 'bob', instanceSpending: 5, storageSpending: 6, storageQuota: '20'})
    })
})

describe('a budget request received while the panel is open', () => {
    const budget = {instanceSpending: 5, storageSpending: 6, storageQuota: 7}
    const aRequest = instanceSpending => ({message: 'More, please', instanceSpending, storageSpending: 60, storageQuota: 70})
    const noRequest = aUser({username: 'bob', budget})
    const requesting = instanceSpending => aUser({username: 'bob', budget, budgetUpdateRequest: aRequest(instanceSpending)})

    it('replaces the edits in progress, leaving nothing to apply until it is decided on', async () => {
        await render(noRequest)
        await act(async () => typeInto(input('instanceSpending'), '9'))

        await update(requesting(50))

        expect(input('instanceSpending').value).toBe('5')
        expect(requestedLimit('instanceSpending')).toEqual({current: '5', requested: '50'})
        expect(button('button.apply')).toBeUndefined()
    })

    it('asks again for the decisions made on the amounts it replaces', async () => {
        await render(requesting(50))
        await decide('instanceSpending', {accept: true})
        await decide('storageSpending', {accept: true})
        await decide('storageQuota', {accept: true})

        await update(requesting(80))

        expect(input('instanceSpending').value).toBe('5')
        expect(button('button.apply')).toBeUndefined()
    })

    it('keeps the edits when only the spending changed', async () => {
        await render(noRequest)
        await act(async () => typeInto(input('instanceSpending'), '9'))

        await update({...noRequest, quota: {...noRequest.quota, budget: {...budget}, current: {instanceSpending: 3}}})

        expect(input('instanceSpending').value).toBe('9')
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
    store = createStore(
        (state = {dimensions: {width: 1024, height: 768}, user: {currentUser: {username: CURRENT_USERNAME}}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await update(userDetails, props)
}

const update = (userDetails, props = {}) =>
    act(async () => root.render(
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

const requestedLimit = name => ({
    current: input(name).value,
    requested: limitGroup(name).querySelector('dl').textContent.replace('user.userAccount.budgetRequest.requested', '')
})

const decide = (name, {accept}) => act(async () => {
    const [acceptButton, declineButton] = limitGroup(name).querySelectorAll('button')
    const chosen = accept ? acceptButton : declineButton
    chosen.click()
})

// A limit's field with its amounts and buttons.
const limitGroup = name => {
    let element = input(name)
    while (!element.querySelector('dl')) {
        element = element.parentElement
    }
    return element
}

const input = name => document.querySelector(`input[name="${name}"]`)

const editableInputs = () => [...document.querySelectorAll('input')]
    .filter(input => input.name && !input.disabled && !input.readOnly)
    .map(input => input.name)
    .sort()

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

const aUser = ({
    username, status = 'ACTIVE', budget = {instanceSpending: 1, storageSpending: 1, storageQuota: 1}, budgetUpdateRequest
}) => ({
    id: 1,
    username,
    name: 'A User',
    email: `${username}@example.org`,
    organization: 'FAO',
    intendedUse: 'Mapping forests',
    activity: {event: 'ACTIVE'},
    status,
    quota: {budget, budgetUpdateRequest}
})

const aBudgetChange = ({message}) => {
    const limits = {instanceSpending: 1, storageSpending: 1, storageQuota: 1}
    return {
        id: 'change-1', message, previous: limits, requested: limits, assigned: limits, closedBy: 'admin',
        creationTime: '2026-12-01T12:00:00.000Z', updateTime: '2026-12-02T12:00:00.000Z'
    }
}
