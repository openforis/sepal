// What the SSH keys panel shows and does, over the real panel, activation, list rows and confirmation. Only the user
// service answers from here.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {SshKeys} from '~/app/home/user/sshKeys'
import {initStore} from '~/store'
import * as user from '~/user'
import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import crudStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {pressButton} from '~test/accountsInteraction.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages((key, values) => values ? `${key} ${JSON.stringify(values)}` : key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CONTEXT_PATH = ['activation', 'contexts', 'root']

let root, container, restoreStore, sshKeys, removeSshKey

beforeEach(() => {
    sshKeys = vi.spyOn(user, 'sshKeys$')
    removeSshKey = vi.spyOn(user, 'removeSshKey$')
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    sshKeys.mockRestore()
    removeSshKey.mockRestore()
})

describe('the SSH keys panel', () => {
    it('lists each key by name, with its type and fingerprint on separate lines', () => {
        const laptop = aKey({id: 1, name: 'Laptop'})
        const desktop = aKey({id: 2, name: 'Desktop', type: 'ssh-rsa', fingerprint: 'SHA256:desktop'})
        givenKeys([laptop, desktop])

        render()

        expect(rows()).toEqual([
            {title: 'Laptop', description: ['ssh-ed25519', laptop.fingerprint]},
            {title: 'Desktop', description: ['ssh-rsa', 'SHA256:desktop']}
        ])
    })

    it('says there are no keys, and what keys are for', () => {
        givenKeys([])

        render()

        expect(document.body.textContent).toContain('user.sshKeys.none')
        expect(document.body.textContent).toContain('user.sshKeys.intro')
    })

    // The SSH entry point has its own address and port, which the web address does not tell.
    it('does not guess an SSH login command from the web address', () => {
        givenKeys([])

        render()

        expect(document.body.textContent).not.toContain(`@${window.location.hostname}`)
    })

    it('removes a key once confirmed, and drops it from the list', async () => {
        const laptop = aKey({id: 1, name: 'Laptop'})
        const desktop = aKey({id: 2, name: 'Desktop', fingerprint: 'SHA256:desktop'})
        givenKeys([laptop, desktop])
        removeSshKey.mockReturnValue(of(null))
        render()

        await act(async () => pressButton(removeButtons()[0]))
        expect(removeSshKey).not.toHaveBeenCalled()
        await act(async () => buttonLabelled('widget.safetyButton.label').click())

        expect(removeSshKey).toHaveBeenCalledWith(laptop.id)
        expect(rows().map(({title}) => title)).toEqual(['Desktop'])
    })

    it.each([
        {count: 19, disabled: false},
        {count: 20, disabled: true}
    ])('with $count keys, add is disabled: $disabled', ({count, disabled}) => {
        givenKeys(Array.from({length: count}, (_, i) => aKey({id: i + 1, fingerprint: `SHA256:${i}`})))

        render()

        expect(addButton().disabled).toBe(disabled)
    })

    // Opened from the footer menu, the panel has nothing to go back to.
    it('closes without opening another panel', () => {
        givenKeys([])
        render()

        act(() => buttonLabelled('button.close').click())

        expect(document.body.textContent).not.toContain('user.sshKeys.title')
    })
})

const givenKeys = keys => sshKeys.mockReturnValue(of(keys))

const render = () => {
    const store = createStore((state = {dimensions: {width: 1024, height: 768}}, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <ActivationContext id='root'>
                    <SshKeys/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
    act(() => {
        expect(activateIn(CONTEXT_PATH, 'sshKeys')).toBe(true)
    })
}

const aKey = (over = {}) => ({
    id: 1, name: 'Laptop', type: 'ssh-ed25519', fingerprint: 'SHA256:UU+gcLVF9cusf1SG79CcIIz41VI08llkOadj4V5fyTM',
    creationTime: '2026-09-28T10:00:00.000Z', ...over
})

const rows = () => [...document.querySelectorAll(`.${crudStyles.info}`)].map(info => ({
    title: info.querySelector(`.${crudStyles.title}`).textContent,
    description: [...info.querySelectorAll(`.${crudStyles.description} div > div:not(:has(div))`)].map(line => line.textContent)
}))

const buttons = () => [...document.querySelectorAll('button')]

const buttonLabelled = label => buttons().find(button => button.textContent === label)

const buttonWithIcon = icon => buttons().filter(button => button.querySelector(`svg[data-icon="${icon}"]`))

const removeButtons = () => buttonWithIcon('trash')

const addButton = () => buttonWithIcon('plus')[0]
