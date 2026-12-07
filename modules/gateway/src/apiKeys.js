import {firstValueFrom} from 'rxjs'

import {post$} from '#sepal/httpClient'

import modules from '../config/modules.json' with {type: 'json'}

const API_KEY_AUTH_URL = `http://${modules.worker}/sessions/api-key-authenticate`
const TASK_API_KEY_AUTH_URL = `http://${modules.taskManager}/tasks/api-key-authenticate`
const TASK_API_KEY_PREFIX = 'task_'

const OK = 200
const UNAUTHORIZED = 401

// sepal-user header the gateway sends itself to call [ADMIN] endpoints internally.
export const INTERNAL_ADMIN_HEADER = {
    'sepal-user': JSON.stringify({
        username: 'sepal-gateway',
        roles: ['application_admin'],
        status: 'ACTIVE',
        systemUser: true
    })
}

// Whose an API key is, and what it was issued to, as the module that issued it answers: `{username, context}`, or
// null when no module knows the key, or no longer does. A task key goes to task-manager, any other key to the worker,
// which knows only the keys of open sessions. The owner's account status is not checked here.
export const apiKeyOwner = async (apiKey, {retry} = {}) => {
    const isTaskKey = apiKey.startsWith(TASK_API_KEY_PREFIX)
    const {statusCode, body} = await firstValueFrom(post$(isTaskKey ? TASK_API_KEY_AUTH_URL : API_KEY_AUTH_URL, {
        body: {apiKey},
        headers: INTERNAL_ADMIN_HEADER,
        responseType: 'json',
        validStatuses: [OK, UNAUTHORIZED],
        ...(retry ? {retry} : {})
    }))
    if (statusCode !== OK) {
        return null
    }
    const {username, sessionId, workerType, taskId} = body
    return {
        username,
        context: isTaskKey ? {workerType: 'task', taskId} : {sessionId, workerType}
    }
}
