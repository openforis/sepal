import {describe, expect, it} from 'vitest'

import {isSupportedRecipeType} from '#sepal/recipe/recipeTypeRegistry'
import {buildRecipeDependencyGraph} from '#sepal/recipe/source/dependencyGraph'
import {readRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {requestGate} from '~/app/home/body/process/recipe/requirements/sourceRequirements'
import {listRecipeTypes} from '~/app/home/body/process/recipeTypeRegistry'
import {registerRecipeTypes} from '~/app/home/body/process/recipeTypes'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// `msg` reads a module-level `intl` that only a rendered IntlProvider assigns, and every recipe-type factory
// calls it while constructing its labels. Stubbing that one function drops the requirement without touching
// production translation code; everything else here is real - the real factories run, the real GUI registry
// fills, and the real shared registry answers.
stubMessages(key => key)

// The one place two production catalogues are compared. It reads both real registries rather than a copied
// list, because a literal list would go stale exactly when a recipe type is added - the case it exists to
// catch. Nothing is rendered and no element tree is inspected.
describe('every GUI recipe type has a shared source definition', () => {
    it('leaves no production recipe type unsupported', () => {
        const withdraw = registerRecipeTypes()
        try {
            const unsupported = listRecipeTypes()
                .map(({id}) => id)
                .filter(id => !isSupportedRecipeType(id))
            expect(unsupported, `unsupported by the shared registry: ${unsupported.join(', ')}`).toEqual([])
        } finally {
            withdraw()
        }
    })
})

it.each(['CLASSIFICATION', 'REGRESSION', 'UNSUPERVISED_CLASSIFICATION'])('the registered %s refuses an empty input list at Input imagery', type => {
    const withdraw = registerRecipeTypes()
    const recipe = {id: 'empty', type, model: {
        inputImagery: {images: []},
        ...(type === 'UNSUPERVISED_CLASSIFICATION' && {clusterer: {type: 'KMEANS', numberOfClusters: 5}})
    }}
    try {
        const gate = requestGate({state: {process: {loadedRecipes: {[recipe.id]: recipe}}}, recipe, operation: 'IMAGE_OUTPUT', heldFor: () => null})

        expect(gate).toMatchObject({
            code: 'CONFIGURATION_UNMET', section: 'process.classification.panel.inputImagery.button',
            read: {item: {id: 'images'}}
        })
    } finally {
        withdraw()
    }
})

it('decorates the registered CCDC count product using its real band presentation', () => {
    const withdraw = registerRecipeTypes()
    const recipe = {id: 'segments', type: 'CCDC', model: {}}
    const graph = buildRecipeDependencyGraph({rootRecipe: recipe, recipesById: new Map([[recipe.id, recipe]])})
    try {
        const read = readRecipeOutput({recipe, product: {name: 'COUNT'}, graph})

        expect(read).toMatchObject({status: 'READY', presentation: {count: {display: {precision: 'int'}, label: 'process.ccdc.bands.count'}}})
    } finally {
        withdraw()
    }
})
