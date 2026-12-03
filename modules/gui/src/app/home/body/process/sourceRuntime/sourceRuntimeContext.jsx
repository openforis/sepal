import React from 'react'
import {useStore} from 'react-redux'

import {withContext} from '~/context'

import {createRecipeOutput} from '../recipe/outputs/recipeOutput'
import {sourceRequirementsOf} from '../recipe/requirements/sourceRequirements'
import {RecipeRetrieve} from '../recipe/retrieve/retrieveOutput'
import {getRecipeType} from '../recipeTypeRegistry'
import {createReduxSourceEnvironment} from './reduxSourceEnvironment'
import {createSourceRuntime} from './sourceRuntime'

// One source runtime per Process instance, wrapping Process inside its retained Section rather than a recipe,
// panel, tab or map layer. Section keeps Process mounted once activated, so what an open panel or mounted layer
// owns survives route navigation. Scoped no wider than that: Browse, Terminal and Tasks have no
// source-resolution concern, and Process teardown is what should end the runtime.
//
// The context value is created once and never replaced, so a catalogue change cannot rerender a consumer. The
// store comes from React Redux rather than the singleton helpers in `store.js`, so the runtime is bound to an
// injected store and stays isolatable.

const Context = React.createContext()

export const createRecipeReads = recipeTypeOf => ({
    recipeOutput: createRecipeOutput(recipeTypeOf),
    recipeRetrieve: new RecipeRetrieve(recipeTypeOf),
    sourceObservationOf: recipe => recipeTypeOf(recipe.type)?.sourceObservation,
    sourceRequirementsOf: recipe => sourceRequirementsOf(recipeTypeOf(recipe.type))
})

const defaultRecipeReads = createRecipeReads(getRecipeType)

export const SourceRuntimeProvider = ({children, recipeReads = defaultRecipeReads}) => {
    const store = useStore()
    const [runtime] = React.useState(() => {
        const environment = createReduxSourceEnvironment({store})
        const {recipeOutput, recipeRetrieve} = recipeReads
        const sourceRuntime = createSourceRuntime({
            planOutput: recipeOutput.plan,
            sourceObservationOf: recipeReads.sourceObservationOf,
            sourceRequirementsOf: recipeReads.sourceRequirementsOf,
            environment$: environment.environment$,
            session: environment.session,
            sessionChanges$: environment.sessionChanges$,
            updateRecipeListing: environment.updateRecipeListing,
            replaceCachedRecipe: environment.replaceCachedRecipe,
            updateAssetEvidence: environment.updateAssetEvidence,
            refreshSources: environment.refreshSources,
            outputsSettled: environment.outputsSettled,
            evidenceSession: environment.evidenceSession,
            recipeCacheClaimant: environment.recipeCacheClaimant,
            writeRecipe: environment.writeRecipe
        })
        return {
            context: {sourceRuntime, recipeOutput, recipeRetrieve},
            close: () => {
                sourceRuntime.close()
                environment.close()
            }
        }
    })

    // Unmounting ends the scope that owned the runtime. Detached operations are told so, rather than left
    // running against an environment that no longer exists.
    React.useEffect(() => () => runtime.close(), [runtime])

    return (
        <Context.Provider value={runtime.context}>
            {children}
        </Context.Provider>
    )
}

export const useSourceRuntime = () => React.useContext(Context)?.sourceRuntime

// Recipe form panels use this as their outer wrapper, which asFunctionalComponent requires to be a class.
export const withSourceRuntime = () => Component => class WithSourceRuntime extends React.Component {
    static contextType = Context

    render() {
        return <Component {...this.props} sourceRuntime={this.context?.sourceRuntime}/>
    }
}

// Map output and Retrieve use configured readers alongside the runtime that holds their evidence.
export const withRecipeReads = withContext(Context)
