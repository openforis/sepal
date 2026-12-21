// No gateway-internal state to update — the event only drives the GUI's usage advice notification.

import {WORKER_SESSION_USAGE_ADVICE} from '#sepal/event/definitions'
import {getLogger} from '#sepal/log'

const log = getLogger('sessionUsageAdviceSubscriber')

const SESSION_USAGE_ADVICE_TOPIC = 'workerSession.SessionUsageAdvice'
const QUEUE = 'gateway.sessionUsageAdvice'

const sessionUsageAdviceSubscriber = event$ => {
    const handler = (_key, content) => {
        const {
            username, sessionId, name = null, typeName = null, suggestedType, suggestedTypeName = null, pattern,
            peakCores, peakRamGiB, currentHourlyCost, suggestedHourlyCost, wasteRatePerHour,
        } = content || {}
        log.debug(() => `SessionUsageAdvice: username=${username}, sessionId=${sessionId}`)
        // Both fields required: sendEvent treats a falsy username as "broadcast to everyone".
        if (username && sessionId) {
            event$.next({
                type: WORKER_SESSION_USAGE_ADVICE,
                data: {
                    username, sessionId, name, typeName, suggestedType, suggestedTypeName, pattern,
                    peakCores, peakRamGiB, currentHourlyCost, suggestedHourlyCost, wasteRatePerHour,
                }
            })
        }
    }

    return {queue: QUEUE, topic: SESSION_USAGE_ADVICE_TOPIC, handler}
}

export {QUEUE, SESSION_USAGE_ADVICE_TOPIC, sessionUsageAdviceSubscriber}
