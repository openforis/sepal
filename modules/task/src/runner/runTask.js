import {getLogger} from '#sepal/log'

import {failureStatus} from './failureStatus.js'

const log = getLogger('task')

const EXECUTING = {messageKey: 'tasks.status.executing', defaultMessage: 'Executing...'}
const COMPLETED = {state: 'COMPLETED', statusDescription: {messageKey: 'tasks.status.completed', defaultMessage: 'Completed!'}}
const CANCELED = {state: 'CANCELED', statusDescription: {messageKey: 'tasks.status.canceled', defaultMessage: 'Canceled.'}}

export const runTask = async ({task, operations, sepal, report, signal, localProcessing}) => {
    const operation = operations[task.operation]
    if (!operation) {
        log.error(`Unknown operation ${task.operation}`)
        return {state: 'FAILED', statusDescription: failureStatus(null)}
    }
    report(EXECUTING)
    try {
        // An operation that has put its result in place completes, even if stopped since.
        const {completed} = await operation(task.params, {sepal, report, signal, localProcessing}) ?? {}
        return signal.aborted && !completed ? CANCELED : COMPLETED
    } catch (error) {
        if (signal.aborted) {
            return CANCELED
        }
        log.error('Failed', error)
        return {state: 'FAILED', statusDescription: failureStatus(error)}
    }
}
