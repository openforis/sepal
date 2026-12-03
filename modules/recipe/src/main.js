import logConfig from '#config/log.json' with {type: 'json'}
import * as server from '#sepal/httpServer'
import {configureServer, getLogger} from '#sepal/log'

import {port} from './config.js'
import {createRequireAuth} from './currentUser.js'
import {initializeDb} from './db.js'
import {FolderRepository} from './folderRepository.js'
import {migrateRecipes} from './migrateRecipes.js'
import {PlacementRepository} from './placementRepository.js'
import {RecipeRepository} from './recipeRepository.js'
import {RecipeService} from './recipeService.js'
import {createRoutes} from './routes.js'
import {createRecipeWs} from './ws.js'

configureServer(logConfig)

const log = getLogger('main')

const main = async () => {
    const db = await initializeDb()
    const recipeRepository = new RecipeRepository(db)
    const recipeService = new RecipeService({
        recipeRepository,
        folderRepository: new FolderRepository(db),
        placementRepository: new PlacementRepository(db)
    })
    const requireAuth = createRequireAuth({log: getLogger('currentUser')})

    await migrateRecipes({repository: recipeRepository, log: getLogger('migrateRecipes')})
    const recipeWs$ = createRecipeWs({changes$: recipeService.changes$})
    await server.start({
        port,
        routes: createRoutes({recipeService, requireAuth}),
        wsRoutes: {'/ws': server.wsStream(ctx => recipeWs$(ctx.arg$))}
    })
    log.info('Initialized')
}

main().catch(log.fatal)
