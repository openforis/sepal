import {execFile} from 'node:child_process'

import {ServerException} from '#sepal/exception'
import {
    GOOGLE_TOKEN_PATH, SANDBOX_SESSION_TOKEN_TYPE, SANDBOX_TOKEN_AUDIENCE
} from '#sepal/googleTokenExchange'

export class GoogleAdcPublicationPending extends ServerException {
    constructor(cause) {
        const message = 'Sandbox update delayed.'
        super(message, {cause, statusCode: 503, userMessage: {message}})
    }
}

export const createGoogleAdcPublisher = sepalHost => async ({id, username, uid, gid, revision, googleTokens}) => {
    const origin = new URL(`https://${sepalHost}`)
    if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
        throw new Error('SEPAL_HOST must name the SEPAL Gateway')
    }
    const projectId = googleTokens?.projectId
    const credentials = {
        type: 'external_account',
        audience: SANDBOX_TOKEN_AUDIENCE,
        subject_token_type: SANDBOX_SESSION_TOKEN_TYPE,
        token_url: new URL(GOOGLE_TOKEN_PATH, origin).href,
        credential_source: {file: '/var/run/sepal-api-key'},
        ...(projectId ? {quota_project_id: projectId} : {}),
    }
    return new Promise((resolve, reject) => {
        const child = execFile('sudo', ['/usr/local/bin/publish-google-adc'], {signal: AbortSignal.timeout(3000)}, error =>
            error ? reject(error) : resolve())
        child.stdin.on('error', reject)
        child.stdin.end(JSON.stringify({id, username, uid, gid, revision, credentials}))
    })
}
