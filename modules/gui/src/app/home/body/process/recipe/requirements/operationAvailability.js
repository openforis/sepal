import _ from 'lodash'
import {Subscription} from 'rxjs'

import {READY} from '#sepal/recipe/output/readImageOutput'
import {judgesMapProduct, NOT_READY} from '#sepal/recipe/output/readiness'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import {CHARTABLE_SEGMENTS} from '#sepal/recipe/requirement/ccdcSegments'
import {INVALID, VALID} from '#sepal/recipe/source/dependencyValidity'

import {getRecipeType} from '../../recipeTypeRegistry'
import {draftDisagreementsOfState} from '../../sourceRuntime/recordCurrency'
import {IMAGE_OUTPUT} from '../outputs/recipeOutput'
import {readOperationReadiness, sectionOfFindings, UNAVAILABLE} from './operationReadiness'
import {
    CONFIGURATION_UNMET,
    establishedIn,
    PIXEL_SEGMENTS,
    readSourceRequirements,
    readSourceRequirementsOf,
    requestGateOf,
    SOURCE_PENDING,
    SOURCE_UNAVAILABLE
} from './sourceRequirements'

// Whether an operation over a recipe may start, assessed from what its type declares it needs of its sources
// (sourceRequirements.js), its current configuration and the current evidence. The action that opens an operation and
// the panel or request carrying it out judge from this one assessment, so they cannot disagree. A type that declares no
// requirement holds nothing back.

// The segment chart: {available, gate, chartable, bands, noChartableBand}. `gate` holds the segments it reads
// (requestGate), `chartable` is what the reference is established to plot, and `bands` the measures among those the
// chart's observations show - those the type's `observedBands(recipe)` names, where it names any. Established, but with
// no band to plot (`noChartableBand`), it is not available either; while what can be plotted is not established, that
// is not known.
export const pixelChartAvailability = ({state, recipe, evidenceOwnerOf, heldFor, now, recipeTypeOf = getRecipeType}) => {
    const reads = readSourceRequirements({state, recipe, evidenceOwnerOf, heldFor, now, recipeTypeOf})
    const gate = requestGateOf(reads, PIXEL_SEGMENTS)
    const chartable = establishedIn(reads.filter(({declaration}) => declaration.requirement?.id === CHARTABLE_SEGMENTS.id), PIXEL_SEGMENTS)
    const bands = chartable ? chartBands(recipe, chartable.measures, recipeTypeOf) : []
    const noChartableBand = Boolean(chartable) && !bands.length
    return {available: !gate && !noChartableBand, gate, chartable, bands, noChartableBand}
}

// A chart running operations at its pixel - observations (PIXEL_OBSERVATIONS) for Time Series, those and the segments
// fitted there (PIXEL_SEGMENTS) for CCDC - as {available, gate, computation}: `gate` being why they may not be
// requested now - in the shape requestGate answers, {wait, withdraw, code, section} - or null. Each is judged by what the
// recipe's type declares it requires (operationReadiness.js), never by its image output. A finding of any, or
// dependencies known unsound, withdraws what is charted, naming the section the finding is said in; otherwise, while
// what any needs is being read, nothing new is requested and what is charted stays; what could not be read is
// unavailable, which finds nothing. A dependency the session edits is executed from storage's copy, so nothing is
// requested while that copy is not the session's (draftDisagreementsOfState), as Retrieve holds an export.
// `computation` is what the chart is computed from (operationReadiness.js): they run at the same pixel, so it is one,
// and a chart charted from another is charted again. What the session does not hold is read by the runtime for as long
// as the operations are watched (watchOperations). `recordOf(id)` is a record of their closure as these reads resolved
// it (operationReadiness.js).
export const pixelOperationsAvailability = ({state, recipe, heldFor, operations, recipeTypeOf = getRecipeType}) => {
    const loadedRecipes = state.process?.loadedRecipes || {}
    const reads = operations.map(operation => readOperationReadiness({recipe, operation, loadedRecipes, heldFor}))
    const [{computation}] = reads
    const gates = reads.map(({readiness, dependencyValidity}) => operationGate(recipe, readiness, dependencyValidity, recipeTypeOf)).filter(Boolean)
    const gate = combineOperationGates(...gates) || draftGate(state, recipe, computation)
    const recordOf = id => reads.map(read => read.recordOf(id)).find(Boolean) || null
    return {available: !gate, gate, computation, recordOf}
}

// A confirmed refusal takes precedence over another prerequisite still being read.
export const combineOperationGates = (...gates) => gates.find(gate => gate?.withdraw) || gates.find(Boolean) || null

// A named map product - CCDC's count - is held to its own readiness, read as an operation by its name: the analysis
// prerequisites of its type and whatever the product adds (#sepal/recipe/output/readiness), as an image is held to its
// readiness (recipeOutput.js, canPreview). Its description stays its own, from configuration; readiness only acquires
// what its needs read. {wait, withdraw, code, section}, or null: a finding withdraws what is drawn, said where it is
// found (SRC for a selected Classification); what is still to be read, or could not be, draws nothing new. A product of
// a type declaring nothing of it is drawn from its description alone (judgesMapProduct). The layer watches the operation
// while it shows it (watchOperations).
export const mapProductGate = ({state, recipe, product, heldFor, recipeTypeOf = getRecipeType}) => {
    const operation = mapProductOperation(recipe, product)
    if (!operation) {
        return null
    }
    const {readiness, dependencyValidity} = readOperationReadiness({
        recipe, operation, loadedRecipes: state.process?.loadedRecipes || {}, heldFor
    })
    return operationGate(recipe, readiness, dependencyValidity, recipeTypeOf)
}

// The operation a named map product's readiness is read as, where its type declares anything of it; null for the image
// output, whose read judges its own readiness.
export const mapProductOperation = (recipe, product) =>
    product && judgesMapProduct(recipeType(recipe.type), product.name) ? product.name : null

// Has the source runtime read what the operations need of a recipe (watchOutput$ with `operation`) until unsubscribed:
// whatever is held to them - a chart's action, its open panel - watches them as it judges them.
export const watchOperations = ({sourceRuntime, recipeId, operations}) => {
    const watches = new Subscription()
    sourceRuntime && operations.forEach(operation =>
        watches.add(sourceRuntime.watchOutput$({recipeId, operation}).subscribe()))
    return watches
}

const draftGate = (state, recipe, computation) => {
    const [draft] = draftDisagreementsOfState(state, computation.map(({id}) => id).filter(id => id !== recipe.id))
    return draft ? {wait: draft.wait, withdraw: false, code: draft.code, section: null} : null
}

const operationGate = (recipe, readiness, validity, recipeTypeOf) => {
    if (readiness.status === NOT_READY) {
        return {wait: false, withdraw: true, code: CONFIGURATION_UNMET, section: sectionOfFindings(recipe, readiness.findings, recipeTypeOf)}
    }
    if (validity?.status === INVALID) {
        return {wait: false, withdraw: true, code: CONFIGURATION_UNMET, section: null}
    }
    if (readiness.status === UNAVAILABLE || validity?.status === UNAVAILABLE) {
        return {wait: false, withdraw: false, code: SOURCE_UNAVAILABLE, section: null}
    }
    return readiness.status === READY && validity?.status === VALID
        ? null
        : {wait: true, withdraw: false, code: SOURCE_PENDING, section: null}
}

// Retrieve of the recipe's image output: {available, gate}, `gate` being why it may not be retrieved, as far as its
// sources decide that (requestGate). A gate that withdraws it is a finding: an open Retrieve closes for it, as a chart
// does, and the section named explains it; one still checking, or unable to check, only holds the submission.
// Retrieve exports a recipe's image, unless its type names another operation Retrieve carries out
// (`retrieveOperation`) - Sampling Design's samples, say.
export const retrieveAvailability = ({recipeTypeOf = getRecipeType, ...question}) =>
    retrieveAvailabilityOf(question, recipeTypeOf(question.recipe.type))

export const retrieveAvailabilityOf = (question, type) => {
    const operation = type?.retrieveOperation || IMAGE_OUTPUT
    const gate = requestGateOf(readSourceRequirementsOf(question, type), operation)
    return {available: !gate, gate}
}

const chartBands = (recipe, measures, recipeTypeOf) => {
    const observedBands = recipeTypeOf(recipe.type)?.observedBands
    return observedBands ? _.intersection(measures, observedBands(recipe)) : measures
}
