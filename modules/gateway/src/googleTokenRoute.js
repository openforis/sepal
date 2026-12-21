import express from 'express'

import {
    ACCESS_TOKEN_TYPE, GOOGLE_TOKEN_PATH, SANDBOX_SESSION_TOKEN_TYPE, SANDBOX_TOKEN_AUDIENCE, TOKEN_EXCHANGE_GRANT
} from '#sepal/googleTokenExchange'
import {getLogger} from '#sepal/log'

import {GoogleTokenRefused} from './googleTokenExchange.js'

const log = getLogger('googleTokenRoute')

export {GOOGLE_TOKEN_PATH}

// The requested scope cannot expand the owner's existing Google grant.
export const googleTokenRoute = exchange => [
    express.urlencoded({extended: false, limit: '4kb'}),
    async (req, res) => {
        res.set('Cache-Control', 'no-store')
        res.set('Pragma', 'no-cache')
        const body = req.body ?? {}
        const {grant_type: grantType} = body
        if (grantType !== TOKEN_EXCHANGE_GRANT) {
            res.status(BAD_REQUEST).json({error: 'unsupported_grant_type'})
            return
        }
        if (body.audience !== SANDBOX_TOKEN_AUDIENCE
            || body.subject_token_type !== SANDBOX_SESSION_TOKEN_TYPE
            || body.requested_token_type !== ACCESS_TOKEN_TYPE
            || body.actor_token !== undefined || body.actor_token_type !== undefined || body.resource !== undefined
        ) {
            res.status(BAD_REQUEST).json({error: 'invalid_request', error_description: 'Unsupported token exchange parameters.'})
            return
        }
        const apiKey = body.subject_token
        if (typeof apiKey !== 'string' || !apiKey) {
            res.status(BAD_REQUEST).json({error: 'invalid_request', error_description: 'No SEPAL key was sent.'})
            return
        }
        try {
            const {accessToken, expiresIn} = await exchange.exchange(apiKey)
            res.json({
                access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn,
                issued_token_type: ACCESS_TOKEN_TYPE
            })
        } catch (error) {
            if (error instanceof GoogleTokenRefused) {
                res.status(BAD_REQUEST).json({error: 'invalid_grant', error_description: error.message})
            } else {
                log.warn(`Failed to exchange an API key for a Google access token: ${error.message}`)
                res.status(SERVICE_UNAVAILABLE).json({
                    error: 'temporarily_unavailable',
                    error_description: 'SEPAL could not provide a Google access token right now. Try again shortly.'
                })
            }
        }
    }
]

const BAD_REQUEST = 400
const SERVICE_UNAVAILABLE = 503
