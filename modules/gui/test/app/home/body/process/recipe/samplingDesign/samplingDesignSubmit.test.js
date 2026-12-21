import {throwError} from 'rxjs'
import {describe, expect, it} from 'vitest'

import {allocationReviewInputs, allocationReviewState} from '#sepal/recipe/samplingDesign/allocationReview'
import {stratumFrameQuestion} from '#sepal/recipe/samplingDesign/stratumFrame'
import {probabilitySourceQuestion, stratumProbabilitiesQuestion} from '#sepal/recipe/samplingDesign/stratumProbabilities'
import {samplingDesignRequirements} from '~/app/home/body/process/recipe/samplingDesign/freshnessRequirements'
import {submitRetrieveRecipeTask} from '~/app/home/body/process/recipe/samplingDesign/samplingDesignRecipe'
import {registerPanelRecipeTypes} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {useRetrieveDelivery} from '../retrieve/retrieveDelivery.test.fixtures'

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
registerPanelRecipeTypes(() => [{id: 'SAMPLING_DESIGN', sourceRequirements: samplingDesignRequirements}])
const delivery = useRetrieveDelivery()

const FRAME = 'SAMPLING_STRATUM_FRAME'
const PROBABILITY = 'SAMPLING_PROBABILITY_SOURCE'

// Frame evidence as an operation returns it, and the design with it published as current (calculationEvidence.js).
const frameOf = model => ({
    dependency: FRAME, contractVersion: 1, question: stratumFrameQuestion(model), digest: 'frame',
    provenance: {recipes: [], assets: [{id: 'users/x/strata', version: 't1'}]}, unversioned: []
})
const sourceOf = model => ({
    dependency: PROBABILITY, contractVersion: 1, question: probabilitySourceQuestion(model), digest: 'source',
    provenance: {recipes: [], assets: [{id: 'users/x/probability', version: 't1'}]}, unversioned: []
})
const withCurrentProbabilitySource = recipe => ({
    ...recipe,
    ui: {
        ...recipe.ui,
        dependencyEvidence: {
            ...recipe.ui.dependencyEvidence,
            [PROBABILITY]: {status: 'OBSERVED', question: probabilitySourceQuestion(recipe.model), evidence: sourceOf(recipe.model), observedAt: Date.now()}
        }
    }
})
const withCurrentFrame = (recipe, observedAt = Date.now()) => ({
    ...recipe,
    ui: {...recipe.ui, dependencyEvidence: {[FRAME]: {status: 'OBSERVED', question: stratumFrameQuestion(recipe.model), evidence: frameOf(recipe.model), observedAt}}}
})
const withAreaEvidence = recipe => ({
    ...recipe,
    model: {
        ...recipe.model,
        stratification: {
            ...recipe.model.stratification,
            strataCalculatedFrom: {
                resource: {id: 'SAMPLING_STRATUM_AREAS', contractVersion: 1},
                question: {scale: recipe.model.stratification.scale ?? null},
                dependencies: {[FRAME]: frameOf(recipe.model)}
            }
        }
    }
})

// The allocation as the Allocation panel applies it: with the record of what it was reviewed for.
const reviewed = model => ({...model, sampleAllocation: {...model.sampleAllocation, reviewedInputs: allocationReviewInputs(model)}})

const designOf = model => ({
    id: 'r1', type: 'SAMPLING_DESIGN', title: 'Design', placeholder: 'Design',
    model,
    ui: {retrieveOptions: {destination: 'SEPAL'}}
})

const savedWithoutEvidence = designOf(reviewed({
    aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [0, 0]]},
    stratification: {type: 'ASSET', assetId: 'users/x/strata', band: 'class', crs: 'EPSG:6933', scale: 30, strata: [{value: 1, label: 'Forest', color: '#0a0', area: 3e8, weight: 1}]},
    proportions: {skip: true},
    sampleAllocation: {
        manual: [true], allocationStrategy: 'EQUAL',
        allocation: [{stratum: 1, label: 'Forest', color: '#0a0', area: 3e8, weight: 1, sampleSize: 30}]
    },
    sampleArrangement: {arrangementStrategy: 'RANDOM', seed: 1}
}))

// The design as it is submitted once its areas were calculated and the frame they read is unchanged.
const recipe = withCurrentFrame(withAreaEvidence(savedWithoutEvidence))

describe('Sampling Design retrieve submission', () => {
    it('does not publish while asset roots are still loading (pending), and notifies', () => {
        submitRetrieveRecipeTask(recipe, {googleAccount: true, assetRoots: undefined})
        expect(delivery.notifications).toHaveLength(1)
        expect(delivery.notifications[0].error).toContain('pending')
        expect(delivery.events).toEqual([])
        expect(delivery.tasks).toEqual([])
    })

    it('refuses a design whose areas were saved without calculation evidence, saying to calculate them once', () => {
        submitRetrieveRecipeTask(withCurrentFrame(savedWithoutEvidence), {googleAccount: true, assetRoots: ['users/me']})

        expect(delivery.notifications).toHaveLength(1)
        expect(delivery.notifications[0]).toMatchObject({
            message: 'process.samplingDesign.retrieve.freshness.title',
            error: 'process.samplingDesign.sectionStatus.stratification.UNKNOWN'
        })
        expect(delivery.tasks).toEqual([])
    })

    it('refuses a design whose frame evidence outlived its authority before the runtime read it again', () => {
        const expired = withCurrentFrame(withAreaEvidence(savedWithoutEvidence), Date.now() - 300001)

        submitRetrieveRecipeTask(expired, {googleAccount: true, assetRoots: ['users/me']})

        expect(delivery.notifications[0]).toMatchObject({
            message: 'process.samplingDesign.retrieve.freshness.title',
            error: 'process.samplingDesign.retrieve.evidence.SOURCE_EXPIRED'
        })
        expect(delivery.tasks).toEqual([])
    })

    it('refuses a design whose allocation was not reviewed for it, saying to review it', () => {
        const unreviewed = {...recipe, model: {...recipe.model, sampleAllocation: {...recipe.model.sampleAllocation, requiresUpdate: false}}}

        submitRetrieveRecipeTask(unreviewed, {googleAccount: true, assetRoots: ['users/me']})

        expect(delivery.notifications[0].error).toBe('process.samplingDesign.retrieve.invalid.reviewRequired')
        expect(delivery.tasks).toEqual([])
    })

    it('submits an unstratified design whose automatic proportions are current, with no area evidence in its samples', () => {
        const unstratified = reviewed({
            ...savedWithoutEvidence.model,
            stratification: {skip: true, crs: 'EPSG:6933', strata: [{value: 1, label: 'All', color: '#000', weight: 1}]},
            proportions: {
                anticipationStrategy: 'PROBABILITY', type: 'ASSET', assetId: 'users/x/probability', band: 'p', scale: 30,
                anticipatedProportions: [{stratum: 1, proportion: 0.5}]
            },
            sampleAllocation: {manual: [true], allocationStrategy: 'EQUAL', allocation: [{stratum: 1, sampleSize: '30'}]}
        })
        const calculatedFrom = {
            resource: {id: 'SAMPLING_STRATUM_PROBABILITIES', contractVersion: 1},
            question: stratumProbabilitiesQuestion(unstratified),
            dependencies: {[FRAME]: frameOf(unstratified), [PROBABILITY]: sourceOf(unstratified)}
        }
        const design = withCurrentProbabilitySource(withCurrentFrame(designOf({
            ...unstratified,
            proportions: {...unstratified.proportions, probabilityPerStratumCalculatedFrom: calculatedFrom}
        })))

        submitRetrieveRecipeTask(design, {googleAccount: true, assetRoots: ['users/me']})

        expect(delivery.notifications).toEqual([])
        expect(delivery.tasks).toHaveLength(1)
        const {params: {recipe: submitted, properties}} = delivery.tasks[0]
        expect(submitted.model.proportions.probabilityPerStratumCalculatedFrom).toEqual(calculatedFrom)
        expect(JSON.stringify(properties)).not.toMatch(/probabilityPerStratumCalculatedFrom|stratumFrameEvidence|strataCalculatedFrom|reviewedInputs/)
    })

    // The task reads the allocation rows it is submitted with, counts as numbers, and judges the review by them.
    it('submits manual counts the uncertainty reads still reviewed over the task\'s own allocation rows', () => {
        const model = reviewed({
            ...savedWithoutEvidence.model,
            proportions: {skip: false, manual: [true], anticipatedProportions: [{stratum: 1, proportion: 0.5}]},
            sampleAllocation: {manual: [true], confidenceLevel: '95', allocation: [{stratum: 1, sampleSize: '30'}]}
        })

        submitRetrieveRecipeTask(withCurrentFrame(withAreaEvidence(designOf(model))), {googleAccount: true, assetRoots: ['users/me']})

        const {params: {recipe: submitted}} = delivery.tasks[0]
        expect(submitted.model.sampleAllocation.allocation[0].sampleSize).toBe(30)
        expect(allocationReviewState(JSON.parse(JSON.stringify(submitted.model)))).toBe('REVIEWED')
    })

    it('publishes and submits when linked with a loaded, non-empty root list', () => {
        submitRetrieveRecipeTask(recipe, {googleAccount: true, assetRoots: ['users/me']})
        expect(delivery.notifications).toEqual([])
        expect(delivery.events).toEqual([{event: 'submit_task', props: expect.objectContaining({recipe_type: 'SAMPLING_DESIGN'})}])
        expect(delivery.tasks).toHaveLength(1)
    })

    it('tells the user why when the task service rejects the design after the panel has closed', () => {
        delivery.response = throwError(() => ({response: {message: 'quota exceeded'}}))

        submitRetrieveRecipeTask(recipe, {googleAccount: true, assetRoots: ['users/me']})

        expect(delivery.notifications).toEqual([{message: 'process.retrieve.error.submit', error: 'quota exceeded'}])
    })
})
