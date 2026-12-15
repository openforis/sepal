import {useEffect} from 'react'
import {filter} from 'rxjs'

import {event$} from '~/api/ws'
import api from '~/apiRegistry'
import format from '~/format'
import {getLogger} from '~/log'
import {msg, richMsg} from '~/translate'
import {Button} from '~/widget/button'
import {Layout} from '~/widget/layout'
import {Notifications} from '~/widget/notifications'
import {SessionName} from '~/widget/sessionName'

const log = getLogger('sessionUsageAdviceMonitor')

const WORKDAY_HOURS = 8

const adviceId = sessionId => `usage-advice-${sessionId}`

// SessionUsageAdviceMonitor — headless: turns the worker's usage advice into the in-app notification
// (docs/superpowers/specs/2026-12-15-instance-usage-advice-design.md §5).
//
// Advisory only: nothing here changes the session. Got it, or clicking the notification away, is
// the acknowledgement that keeps the follow-up email from being sent.
export const SessionUsageAdviceMonitor = () => {
    useEffect(() => {
        // The advice this browser has on screen and not yet acknowledged, so the Got it button's own
        // dismissal is not reported a second time.
        const open = new Set()

        const subscription = event$.pipe(
            filter(({type}) => type === 'workerSessionUsageAdvice')
        ).subscribe(({data = {}}) => {
            const {sessionId} = data
            open.add(sessionId)
            const acknowledge = () => {
                if (open.delete(sessionId)) {
                    dismissAdvice(sessionId)
                }
            }
            Notifications.info({
                id: adviceId(sessionId),
                message: message(data),
                content: adviceContent(data, acknowledge),
                onDismiss: acknowledge,
                timeout: 0
            })
        })

        return () => subscription.unsubscribe()
    }, [])
    return null
}

const message = ({pattern, name, typeName, peakCores, peakRamGiB}) => {
    const instance = <SessionName name={name} type={typeName}/>
    switch (pattern) {
        case 'neverUsed':
            return richMsg('user.userSession.advice.neverUsed', {instance})
        case 'gpuUnused':
            return richMsg('user.userSession.advice.gpuUnused', {instance})
        case 'idle':
            return richMsg('user.userSession.advice.idle', {instance})
        default:
            return richMsg('user.userSession.advice.oversized', {instance, cores: peakCores, ram: peakRamGiB})
    }
}

const adviceContent = (data, acknowledge) => dismiss => {
    const {suggestedTypeName, suggestedHourlyCost, currentHourlyCost, wasteRatePerHour} = data
    return (
        <Layout type='vertical' spacing='compact'>
            <div>
                {richMsg('user.userSession.advice.suggestion', {
                    type: <SessionName type={suggestedTypeName}/>,
                    suggestedCost: format.dollarsPerHour(suggestedHourlyCost),
                    currentCost: format.dollarsPerHour(currentHourlyCost),
                    hourly: format.dollarsPerHour(wasteRatePerHour),
                    daily: format.dollars(wasteRatePerHour * WORKDAY_HOURS)
                })}
            </div>
            <div>{msg('user.userSession.advice.restart')}</div>
            <Layout type='horizontal' spacing='compact'>
                <Button
                    look='default'
                    shape='pill'
                    label={msg('user.userSession.advice.gotIt')}
                    onClick={() => {
                        acknowledge()
                        dismiss()
                    }}
                />
            </Layout>
        </Layout>
    )
}

const dismissAdvice = sessionId =>
    api.sessions.dismissUsageAdvice$(sessionId).subscribe({
        error: error => log.error('Failed to acknowledge the usage advice', error)
    })
