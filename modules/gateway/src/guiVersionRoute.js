import {firstValueFrom} from 'rxjs'

import {get$} from '#sepal/httpClient'
import {getLogger} from '#sepal/log'

import modules from '../config/modules.json' with {type: 'json'}

const log = getLogger('guiVersion')

const VERSION = /^[0-9a-f]{12}$/

// Resolves the version the gui serves, or undefined for a gui that answers without one, like the Vite dev server.
// Rejects only while the gui cannot answer.
export const readGuiVersion = async ({untilReachable = false} = {}) => {
    try {
        const {body} = await firstValueFrom(get$(`http://${modules.gui}/version.json`, {
            responseType: 'json',
            ...(untilReachable ? {retry: {maxRetries: -1}} : {})
        }))
        return VERSION.test(body?.version) ? body.version : undefined
    } catch (error) {
        if (error.statusCode && error.statusCode < 500) {
            return undefined
        }
        throw error
    }
}

// The gui announces its start here. Internal: Caddy forwards only /api/* to the gateway.
export const guiStartedRoute = guiVersion => (_req, res) => {
    res.status(204).end()
    guiVersion.refresh().catch(error => log.error('Cannot refresh the gui version', error))
}
