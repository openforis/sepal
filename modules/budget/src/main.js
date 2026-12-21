import {Subject} from 'rxjs'

import logConfig from '#config/log.json' with {type: 'json'}
import * as server from '#sepal/httpServer'
import {configureServer, getLogger} from '#sepal/log'
import {initMessageQueue} from '#sepal/messageQueue'

import {createBudgetApi} from './budgetApi.js'
import {createBudgetManager} from './budgetManager.js'
import {BudgetRepository} from './budgetRepository.js'
import {amqpUri, config} from './config.js'
import {initializeDb} from './db.js'
import {createEnforcement} from './enforcement.js'
import * as budgetEvents from './events.js'
import {createBudgetComponent} from './index.js'
import {OpenSessionUseRepository} from './openSessionUse.js'
import {createPricing} from './pricing.js'
import {createReconciler} from './reconciler.js'
import {registerBudgetRoutes} from './routes.js'
import {createSeed} from './seed.js'
import {createSessionEventHandlers} from './sessionEventHandlers.js'
import {createUserClient} from './userClient.js'
import {createWorkerClient} from './workerClient.js'
import {createBudgetWs} from './ws.js'

configureServer(logConfig)

const log = getLogger('main')

let component = null

const main = async () => {
    const db = await initializeDb()

    const pricing = createPricing()
    const userClient = createUserClient(config)
    const workerClient = createWorkerClient()

    const repo = new BudgetRepository(db, () => new Date())
    const budgetManager = createBudgetManager({repo, pricing, userClient, events: budgetEvents})

    const openSessionUse = new OpenSessionUseRepository(db)
    const handlers = createSessionEventHandlers({
        openSessionUse,
        budgetCommands: budgetManager.commands,
    })

    const enforcement = createEnforcement({budgetManager, userClient, openSessionUse, events: budgetEvents})
    const reconciler = createReconciler({workerClient, openSessionUse, clock: () => new Date()})

    // A seed failure must not crash boot: the hourly reconciler heals open_session_use once the
    // worker is reachable.
    const seed = createSeed({workerClient, openSessionUse})
    try {
        await seed()
    } catch (error) {
        log.warn('Seed failed; open_session_use will self-heal via the hourly reconciler', error)
    }

    const spending$ = new Subject()
    const budgetChange$ = new Subject()
    component = createBudgetComponent({budgetManager, handlers, enforcement, reconciler, spending$, budgetChange$})
    const budgetApi = createBudgetApi({budgetManager, openSessionUse, publishBudgetChange: component.publishBudgetChange})
    const budgetWs$ = createBudgetWs({budgetManager, spending$, budgetChange$})

    await initMessageQueue(amqpUri, {
        publishers: [...budgetEvents.BUDGET_PUBLISHERS],
        subscribers: component.subscribers,
    })

    component.start()

    await server.start({
        port: config.port,
        routes: router => {
            router.get('/healthcheck', ctx => {
                ctx.body = {status: 'ok'}
            })
            return registerBudgetRoutes(router, budgetApi)
        },
        wsRoutes: {
            '/ws': server.wsStream(ctx => budgetWs$(ctx.arg$)),
        },
    })

    log.info('Initialized')
}

const stop = async () => {
    if (component) {
        try {
            component.stop()
        } catch (error) {
            log.error('Error stopping budget component', error)
        }
    }
    process.exit(0)
}

process.once('SIGTERM', stop)
process.once('SIGINT', stop)

main().catch(error => {
    log.error('Fatal', error)
    process.exit(1)
})
