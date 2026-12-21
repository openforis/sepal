import {of, Subject} from 'rxjs'

import {EvidenceRegistry} from '~/app/home/body/process/sourceRuntime/evidenceRegistry'

// A recipe's source evidence watched as its editor watches it, over a session the test gives and replaces between
// updates (`rerender`). `evidence()` is what the lifecycle published for the recipe, apart from its marks that it is
// reading again and the observation it was published by. `dispose()` ends the watch.
export const watchEvidence = (observation, props) => {
    const dispatched = []
    const changes$ = new Subject()
    let current = {catalogue: [], assetEvidence: {}, earthEngineGeneration: {}, ...props}
    let subscription = null
    const load$ = id => current.loadRecipe$ ? current.loadRecipe$(id) : of(current.loadedRecipes[id])
    const registry = new EvidenceRegistry({
        session: () => ({
            loadedRecipes: {...current.loadedRecipes, [current.recipe.id]: current.recipe},
            catalogue: current.catalogue,
            openRecipeIds: [],
            saves: {},
            assetEvidence: current.assetEvidence,
            sourceRefreshes: {},
            earthEngineGeneration: current.earthEngineGeneration
        }),
        sessionChanges$: changes$,
        claimRecords: () => ({use: () => {}, load$, reload$: load$, release: () => {}}),
        write: ({writes}) => {
            dispatched.push(...writes)
            return true
        }
    })
    return {
        start: () => {
            subscription?.unsubscribe()
            subscription = registry.watch$({recipeId: current.recipe.id, observation}).subscribe()
        },
        rerender: next => {
            current = {...current, ...next}
            changes$.next()
        },
        evidence: () => dispatched
            .filter(({path}) => path === 'ui.sourceEvidence')
            .map(({value: {observationId: _observationId, ...evidence}}) => evidence),
        dispose: () => subscription?.unsubscribe()
    }
}
