import {of} from 'rxjs'
import {beforeEach} from 'vitest'

import * as events from '~/eventPublisher'
import {Notifications} from '~/widget/notifications'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'

// Where an export goes once a Retrieve is accepted: the task service, the analytics event and the notification a
// rejection raises. `response` is what the service answers a submission with, an observable the case may settle later;
// by default it accepts. Call once per file, at its top level.
export const useRetrieveDelivery = () => {
    const delivery = {tasks: [], events: [], notifications: [], response: null}
    stubPanelApi(() => ({tasks: {submit$: task => {
        delivery.tasks.push(task)
        return delivery.response || of(task)
    }}}))
    stubPanelFunctions(events, {publishEvent: (event, props) => delivery.events.push({event, props})})
    stubPanelFunctions(Notifications, {error: notification => delivery.notifications.push(notification)})
    beforeEach(() => {
        delivery.tasks.length = 0
        delivery.events.length = 0
        delivery.notifications.length = 0
        delivery.response = null
    })
    return delivery
}
