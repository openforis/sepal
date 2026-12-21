import {createRequire} from 'node:module'

import {RedisStore as RedisSessionStore} from 'connect-redis'
import express from 'express'
import Session from 'express-session'
import {createClient} from 'redis'
import {Subject} from 'rxjs'
import {v4 as uuid} from 'uuid'
import {WebSocketServer} from 'ws'

import logConfig from '#config/log.json' with {type: 'json'}
import {configureServer, getLogger} from '#sepal/log'
import {initMessageQueue} from '#sepal/messageQueue'

import modules from '../config/modules.json' with {type: 'json'}
import {AuthMiddleware} from './authMiddleware.js'
import {amqpUri, port, redisUri, sandboxDefaultInstanceType, sepalHost} from './config.js'
import {initializeGoogleAccessTokenRefresher} from './googleAccessToken.js'
import {GoogleAccessTokenMiddleware} from './googleAccessTokenMiddleware.js'
import {createGoogleTokenExchange} from './googleTokenExchange.js'
import {GOOGLE_TOKEN_PATH, googleTokenRoute} from './googleTokenRoute.js'
import {GuiVersion} from './guiVersion.js'
import {guiStartedRoute, readGuiVersion} from './guiVersionRoute.js'
import {restrictMetricsToAdmins} from './metricsAccess.js'
import {passwordResetRoute} from './passwordResetRoute.js'
import {Proxy} from './proxy.js'
import {sandboxInteractionRoute} from './sandbox/sandboxInteractionRoute.js'
import {createSandboxProxy} from './sandbox/sandboxProxy.js'
import {sandboxServerRoute} from './sandbox/sandboxServerRoute.js'
import {createSandboxSessionManager} from './sandbox/sandboxSessionManager.js'
import {sandboxStartRoute} from './sandbox/sandboxStartRoute.js'
import {sessionAppDissociatedSubscriber} from './sandbox/sessionAppDissociatedSubscriber.js'
import {sessionExpiryClosedSubscriber} from './sandbox/sessionExpiryClosedSubscriber.js'
import {sessionExpiryNotifiedSubscriber} from './sandbox/sessionExpiryNotifiedSubscriber.js'
import {sessionUsageAdviceSubscriber} from './sandbox/sessionUsageAdviceSubscriber.js'
import {workerSessionClosedSubscriber} from './sandbox/workerSessionClosedSubscriber.js'
import {SessionManager} from './session.js'
import {userSessionStarter} from './userSession.js'
import {UserStore} from './userStore.js'
import {initializeWebSocketServer} from './websocket.js'
import {webSocketUpgradeHandler} from './webSocketUpgrade.js'

const require = createRequire(import.meta.url)
const apiMetrics = require('prometheus-api-metrics')

configureServer(logConfig)

const log = getLogger('gateway')

const event$ = new Subject()

const main = async () => {
    const redis = await createClient({url: redisUri})
        .on('connect', () => log.info('Connected to Redis:', redisUri))
        .on('error', err => log.error('Redis connection error', err))
        .connect()

    const userStore = UserStore(redis, event$)
    const sessionStore = new RedisSessionStore({client: redis})

    const {messageHandler, logout, invalidateOtherSessions, ensureSessionFor, normalizeCase: normalizeSessionCase} = SessionManager(sessionStore, redis, event$)

    try {
        await userStore.normalizeCache()
        await normalizeSessionCase()
    } catch (error) {
        log.error('Cannot normalize the user and session caches in Redis, continuing', error)
    }

    const {authMiddleware} = AuthMiddleware(userStore, ensureSessionFor)
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(userStore)
    const {proxyEndpoints} = Proxy(userStore, authMiddleware, googleAccessTokenMiddleware)

    const sandboxSessionManager = createSandboxSessionManager({
        workerBaseUrl: `http://${modules.worker}`,
        defaultInstanceType: sandboxDefaultInstanceType
    })
    const sandboxProxy = createSandboxProxy({
        resolveTarget: sandboxSessionManager.resolveTarget,
        ensureServerStarted: sandboxSessionManager.ensureServerStarted,
        forgetServerStarted: sandboxSessionManager.forgetServerStarted,
        sepalHost
    })
    const {handler: sandboxStartHandler} = sandboxStartRoute(sandboxSessionManager)
    const {handler: sandboxInteractionHandler} = sandboxInteractionRoute(sandboxSessionManager)
    const {handler: sandboxServerHandler} = sandboxServerRoute(sandboxSessionManager)
    const sandboxClosedSubscriber = workerSessionClosedSubscriber(sandboxSessionManager, event$)
    const sandboxAppDissociatedSubscriber = sessionAppDissociatedSubscriber(sandboxSessionManager, event$)
    const expiryNotifiedSubscriber = sessionExpiryNotifiedSubscriber(event$)
    const expiryClosedSubscriber = sessionExpiryClosedSubscriber(event$)
    const usageAdviceSubscriber = sessionUsageAdviceSubscriber(event$)

    const getSecret = async () => {
        const secret = await redis.get('secret')

        if (secret) {
            log.info('Reusing saved secret')
            return secret
        } else {
            const secret = uuid()
            log.info('Creating new secret')
            await redis.set('secret', secret)
            return secret
        }
    }

    await initMessageQueue(amqpUri, {
        publishers: [
            {key: 'systemEvent', publish$: event$},
        ],
        subscribers: [
            {queue: 'gateway.userLocked', topic: 'user.UserLocked', handler: messageHandler},
            {
                queue: sandboxClosedSubscriber.queue,
                topic: sandboxClosedSubscriber.topic,
                handler: sandboxClosedSubscriber.handler
            },
            {
                queue: sandboxAppDissociatedSubscriber.queue,
                topic: sandboxAppDissociatedSubscriber.topic,
                handler: sandboxAppDissociatedSubscriber.handler
            },
            {
                queue: expiryNotifiedSubscriber.queue,
                topic: expiryNotifiedSubscriber.topic,
                handler: expiryNotifiedSubscriber.handler
            },
            {
                queue: expiryClosedSubscriber.queue,
                topic: expiryClosedSubscriber.topic,
                handler: expiryClosedSubscriber.handler
            },
            {
                queue: usageAdviceSubscriber.queue,
                topic: usageAdviceSubscriber.topic,
                handler: usageAdviceSubscriber.handler
            }
        ]
    })

    const guiVersion = new GuiVersion(readGuiVersion)

    const app = express()
    app.disable('x-powered-by')
    // Caddy, the one hop in front, sets X-Forwarded-For to the client's address: req.ip is what logins are throttled by.
    app.set('trust proxy', 1)
    
    const secret = await getSecret()

    const sessionParser = Session({
        store: sessionStore,
        secret,
        name: 'SEPAL-SESSIONID',
        cookie: {
            httpOnly: true,
            sameSite: true,
            secure: true
        },
        proxy: true,
        resave: false,
        saveUninitialized: false,
        unset: 'destroy'
    })
    
    app.post('/gui/started', guiStartedRoute(guiVersion))
    // The sandbox session key in the token exchange form authorizes this request.
    app.post(GOOGLE_TOKEN_PATH, googleTokenRoute(createGoogleTokenExchange()))

    app.use(sessionParser)
    app.use(userStore.userMiddleware)

    // Auth not needed for these endpoints
    app.post('/api/user/logout', logout)
    app.post('/api/user/invalidateOtherSessions', invalidateOtherSessions)
    app.post('/api/user/password/reset', passwordResetRoute(userSessionStarter(userStore, ensureSessionFor)))

    restrictMetricsToAdmins(app, authMiddleware)
    app.use('/api/gateway/metrics', apiMetrics({metricsPath: '/api/gateway/metrics'}))

    // authMiddleware FIRST so the route and the proxy see the injected sepal-user. /api/sandbox/start
    // must be matched before the /api/sandbox/** proxy, so it is registered first.
    app.use('/api/sandbox/start', authMiddleware, googleAccessTokenMiddleware, sandboxStartHandler)
    // The GUI's interaction reports — matched before the /api/sandbox/** proxy for the same reason
    // as /start. No googleAccessTokenMiddleware: nothing downstream of it needs a Google token.
    app.use('/api/sandbox/interaction', authMiddleware, sandboxInteractionHandler)
    app.use('/api/sandbox/server', authMiddleware, sandboxServerHandler)
    app.use('/api/sandbox', authMiddleware, googleAccessTokenMiddleware, sandboxProxy.middleware)

    const proxies = proxyEndpoints(app)
    // Read only once listening: a gui starting meanwhile is then caught by this read or by its /gui/started.
    const server = app.listen(port, () => guiVersion.refresh({untilReachable: true}))

    const wss = new WebSocketServer({
        noServer: true,
        perMessageDeflate: false
    })

    // avoid MaxListenersExceededWarning
    server.setMaxListeners(30)

    initializeGoogleAccessTokenRefresher({userStore, event$})
    initializeWebSocketServer({wss, userStore, event$, guiVersion})

    sandboxSessionManager.start()
    log.info('Sandbox session manager started')

    const shutdown = signal => {
        log.info(`Received ${signal}, shutting down`)
        sandboxSessionManager.stop()
        server.close(() => process.exit(0))
        // Fail-safe: force exit if the server doesn't close in time.
        setTimeout(() => process.exit(0), 10000).unref()
    }
    process.on('SIGTERM', () => shutdown('SIGTERM'))
    process.on('SIGINT', () => shutdown('SIGINT'))

    server.on('upgrade', webSocketUpgradeHandler({sessionParser, userStore, wss, sandboxProxy, proxies, event$}))
    
    process.on('uncaughtException', error => {
        log.fatal('Uncaught exception', error)
    })
}

main().catch(error => {
    log.fatal(error)
    process.exit(1)
})
