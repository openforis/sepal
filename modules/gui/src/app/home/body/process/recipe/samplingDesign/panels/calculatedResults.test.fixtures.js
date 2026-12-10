import {allocationReviewInputs} from '#sepal/recipe/samplingDesign/allocationReview'
import {stratumFrameQuestion} from '#sepal/recipe/samplingDesign/stratumFrame'
import {probabilitySourceQuestion, stratumProbabilitiesQuestion} from '#sepal/recipe/samplingDesign/stratumProbabilities'

const FRAME = 'SAMPLING_STRATUM_FRAME'
const PROBABILITY = 'SAMPLING_PROBABILITY_SOURCE'
const AOI = {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [0, 0]]}

// A design stratified by a classification, its areas calculated over a frame of this digest, or saved without
// evidence, its proportions skipped unless given, and its allocation, where asked for, reviewed over them.
export const stratified = ({eeStrategy = 'ONLINE', areas, proportions, allocation}) => {
    const model = {
        aoi: AOI,
        stratification: {
            type: 'RECIPE', recipeId: 'classification-1', band: 'class', crs: 'EPSG:6933', scale: 30, eeStrategy,
            strata: [{value: 1, label: 'Original', color: '#00aa00', area: 100, weight: 1}]
        },
        proportions: {skip: true}
    }
    if (areas) {
        model.stratification.strataCalculatedFrom = areasFrom(frameOf(model, {digest: areas}))
    }
    if (proportions) {
        model.proportions = anticipated(model, proportions)
    }
    if (allocation) {
        model.sampleAllocation = {manual: [true], allocationStrategy: 'EQUAL', allocation: [{stratum: 1, sampleSize: 30}]}
        model.sampleAllocation.reviewedInputs = allocationReviewInputs(model)
    }
    return {sources: ['classification-1', ...SOURCE_RECIPES], model}
}

// A design whose stratification source and band are selected, its areas not calculated yet.
export const selected = () => {
    const design = stratified({})
    delete design.model.stratification.strata
    return design
}

// An unstratified design over an AOI another recipe holds, its automatic proportions calculated over a frame of this
// digest, saved without evidence, or not calculated yet.
export const unstratified = proportions => {
    const model = {
        aoi: {type: 'RECIPE', id: 'aoi-recipe'},
        stratification: {skip: true, crs: 'EPSG:6933', strata: [{value: 1, label: 'All', color: '#000000', weight: 1}]}
    }
    model.proportions = anticipated(model, proportions)
    return {sources: ['aoi-recipe', ...SOURCE_RECIPES], model}
}

// The probability recipe the proportions select, and a recipe it reads.
const SOURCE_RECIPES = ['probability-1', 'mosaic-1']

// Proportions anticipated from a probability recipe, calculated over a frame and probability source of these digests, or
// entered by hand - `manual` true for the form's toggle, or 'flag' as an earlier version saved it - `legacyFrame` the frame evidence
// a client of the previous release saved with them, null included, and `requiresUpdate` the flag an earlier version did.
const anticipated = (model, {frame, source = 'source', legacyFrame, rows, manual = false, empty = false, eeStrategy = 'ONLINE', requiresUpdate}) => {
    const proportions = {
        skip: false, manual: manual === 'flag' ? true : manual ? [true] : [], anticipationStrategy: 'PROBABILITY', type: 'RECIPE', recipeId: 'probability-1', band: 'p',
        scale: 30, eeStrategy, percentage: false, ...requiresUpdate !== undefined && {requiresUpdate},
        probabilityPerStratum: empty ? null : [{stratum: 1, probability: 0.5}],
        anticipatedProportions: empty ? null : rows || [{stratum: 1, proportion: 0.5}]
    }
    const design = {...model, proportions}
    return {
        ...proportions,
        ...(frame && {probabilityPerStratumCalculatedFrom: probabilitiesFrom(design, {frame, source})}),
        ...(legacyFrame !== undefined && {stratumFrameEvidence: legacyFrame && frameOf(design, {digest: legacyFrame})})
    }
}

// The frame's evidence as Earth Engine answers it for a model, read from the one recipe its sources name.
export const frameOf = (model, {digest = 'frame', revision = 1, unversioned = []}) => ({
    dependency: FRAME, contractVersion: 1, question: stratumFrameQuestion(model), digest,
    provenance: {recipes: [{id: model.stratification.recipeId || model.aoi.id, revision}], assets: []}, unversioned
})

// The probability source's evidence as Earth Engine answers it for a model: the probability recipe and what it reads.
export const sourceOf = (model, {digest = 'source', revision = 1, upstream = 1, unversioned = []} = {}) => ({
    dependency: PROBABILITY, contractVersion: 1, question: probabilitySourceQuestion(model), digest,
    provenance: {recipes: [{id: 'mosaic-1', revision: upstream}, {id: 'probability-1', revision}], assets: []}, unversioned
})

export const areasFrom = evidence => ({
    resource: {id: 'SAMPLING_STRATUM_AREAS', contractVersion: 1}, question: {scale: 30}, dependencies: {[FRAME]: evidence}
})

export const probabilitiesFrom = (model, {frame, source, sourceRevision = 1}) => ({
    resource: {id: 'SAMPLING_STRATUM_PROBABILITIES', contractVersion: 1},
    question: stratumProbabilitiesQuestion(model),
    dependencies: {[FRAME]: frameOf(model, {digest: frame}), [PROBABILITY]: sourceOf(model, {digest: source, revision: sourceRevision})}
})
