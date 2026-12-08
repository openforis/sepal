import express from 'express'

import {getLogger} from '#sepal/log'

import {GoogleTokenRefused} from './googleTokenExchange.js'

const log = getLogger('googleTokenRoute')

// Credentials files in sandboxes name it, so it does not move.
export const GOOGLE_TOKEN_PATH = '/api/google/token'

// A token endpoint as google-auth's external_account_authorized_user credentials call it: an OAuth refresh-token grant
// whose refresh token is a SEPAL API key, such as a sandbox's session key. Those credentials also send placeholder
// client credentials as Basic authentication, which mean nothing here; the route is registered before the gateway's
// authentication for that reason. Neither the key nor the token is logged.
export const googleTokenRoute = exchange => [
    express.urlencoded({extended: false, limit: '4kb'}),
    async (req, res) => {
        res.set('Cache-Control', 'no-store')
        res.set('Pragma', 'no-cache')
        const {grant_type: grantType, refresh_token: apiKey} = req.body ?? {}
        if (grantType !== 'refresh_token') {
            res.status(BAD_REQUEST).json({error: 'unsupported_grant_type'})
            return
        }
        if (typeof apiKey !== 'string' || !apiKey) {
            res.status(BAD_REQUEST).json({error: 'invalid_request', error_description: 'No SEPAL key was sent.'})
            return
        }
        try {
            const {accessToken, expiresIn} = await exchange.exchange(apiKey)
            res.json({access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn})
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
