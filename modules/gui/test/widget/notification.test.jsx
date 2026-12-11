import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {Notification} from '~/widget/notification'
import {manuallyDismissed$, published$} from '~/widget/notificationPublisher'
import {stubMessages} from '~test/stubMessages.test.fixtures'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

stubMessages(key => key)

describe('a declarative notification', () => {
    let root, container, published, dismissed, subscriptions

    const render = props => act(() => root.render(<Notification id='n' {...props}/>))

    beforeEach(() => {
        published = []
        dismissed = []
        subscriptions = [
            published$.subscribe(notification => published.push(notification)),
            manuallyDismissed$.subscribe(id => dismissed.push(id))
        ]
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        subscriptions.forEach(subscription => subscription.unsubscribe())
    })

    it('is on screen while the component is, at its level, for as long as the component lives', () => {
        render({level: 'warning', message: 'changed'})

        expect(published).toEqual([expect.objectContaining({
            id: 'n', level: 'warning', message: 'changed', timeout: 0, dismissable: false
        })])
    })

    it('follows its props, updating the same notification in place', () => {
        render({message: 'first'})

        render({message: 'second'})

        expect(published.map(({id, message}) => ({id, message}))).toEqual([
            {id: 'n', message: 'first'},
            {id: 'n', message: 'second'}
        ])
    })

    it('passes content through', () => {
        const content = () => null

        render({message: 'm', content})

        expect(published[0].content).toBe(content)
    })

    it('goes when the component does', () => {
        render({message: 'm'})

        act(() => root.render(null))

        expect(dismissed).toEqual(['n'])
    })
})
