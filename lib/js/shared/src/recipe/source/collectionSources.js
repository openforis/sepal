import {
    classifierFeatures,
    OPTICAL_DATA_SETS,
    UNSUPPLIED_CLASSIFIER_INPUTS,
    unsuppliedClassifierInputFindings
} from '../classifierInputs.js'
import {collectionType, INVALID_RADAR_DATA_SETS, PLANET, radarDataSetIssue} from '../collectionType.js'
import {CLASSIFIER} from '../output/readiness.js'
import {SENTINEL_1} from '../radar/sensors.js'
import {fromId, fromList, idResults} from './extract.js'
import {assetReference, recipeReference} from './reference.js'

// The `sources` submodel shared by every recipe that builds its collection through
// lib/js/ee/src/timeSeries/collection.js - CCDC, Time Series and Phenology. Change Alerts receives a copy of a CCDC
// recipe's submodel when its reference is selected, and takes only its asset list (type/changeAlerts.js).
//
// Two halves, because not every consumer has both. A Planet mosaic merges the same asset list without ever
// classifying, so it takes the assets alone.
//
// The roles live here rather than in each definition for the same reason the AOI's does: they name positions
// in one shared persisted shape, so four copies of the same string would be four places to drift.

export const CLASSIFICATION_SOURCE = 'CLASSIFICATION_SOURCE'
export const SOURCE_IMAGERY = 'SOURCE_IMAGERY'

export const radarDataSetRequirement = ({operations, allowAlos2}) => ({
    code: INVALID_RADAR_DATA_SETS,
    operations,
    findings: model => {
        const issue = radarDataSetIssue(model?.sources?.dataSets, {allowAlos2})
        return issue ? [{path: ['model', 'sources', 'dataSets'], ...issue}] : []
    }
})

// A bare recipe id, and optional: an absent one is a collection nobody chose to classify.
export const fromClassificationSource = model =>
    fromId({
        model,
        keys: ['sources', 'classification'],
        toReference: recipeReference,
        role: CLASSIFICATION_SOURCE
    })

// Bare ids of the ImageCollections planet/collection.js merges, in model order - the order is part of the
// request. An entry that exists without an id is a broken selection rather than an unmade one.
export const fromSourceAssets = model =>
    fromList({
        model,
        keys: ['sources', 'assets'],
        role: SOURCE_IMAGERY,
        itemResults: (id, path) => idResults({
            id,
            toReference: assetReference,
            role: SOURCE_IMAGERY,
            path,
            required: true
        })
    })

// The asset list is only read on the Planet branch (lib/js/ee/src/timeSeries/collection.js chooses radar,
// then optical, then Planet, and only planetImages touches it). The sources panel does not clear `assets`
// when the data set type changes, so an optical or radar model routinely carries a list left behind by an
// earlier Planet selection. Emitting it would pin a source the recipe cannot read.
//
// The classification is not conditional: collection.js resolves it BEFORE choosing a branch, so it is a dependency of
// every source type. A recipe that classifies its collection's images with the Classification its Sources select needs
// them to carry what the classifier reads (classifierInputs.js): refused at the data sets where optical or radar data
// sets that can be chosen for the years its execution reads (`period`, its type's dataSetPeriod) would, otherwise at
// the classification. Selecting none requires nothing. For CCDC and Time Series a prerequisite of their analysis
// (selectedClassificationPrerequisites); Phenology holds its image to it. Change Alerts uses no Classification
// (type/changeAlerts.js).
export const collectionClassifierRequirement = ({period, radarSensors = [SENTINEL_1]}) => ({
    code: UNSUPPLIED_CLASSIFIER_INPUTS,
    findings: (model, {recordsOf}) => unsuppliedClassifierInputFindings({
        required: classifierFeatures(recordsOf(CLASSIFICATION_SOURCE)),
        model,
        offered: [...OPTICAL_DATA_SETS, ...radarSensors],
        period: period(model)
    })
})

// Time Series and CCDC: a Classification their Sources select is part of the analysis configured (analysisPrerequisites,
// output/readiness.js), so every operation and map product over their collection - images, charts, downloads, CCDC's
// count - needs its classifier trainable (CLASSIFIER), whatever bands are asked of it, and the collection's images to
// carry what that classifier reads. That is a policy rather than what each needs to run: readiness acquires the evidence
// training would read, whatever is computed. Repairing the Classification, or deselecting it, releases them; a decision
// tree supplied needs no training. Phenology needs it only for a classified band it saves (classifiedOutputNeed).
export const selectedClassificationPrerequisites = ({period, radarSensors}) => ({
    needs: {[CLASSIFICATION_SOURCE]: CLASSIFIER},
    requirements: [collectionClassifierRequirement({period, radarSensors})]
})

export const fromCollectionSources = model => [
    ...fromClassificationSource(model),
    ...(collectionType(model?.sources?.dataSets) === PLANET
        && !radarDataSetIssue(model?.sources?.dataSets, {allowAlos2: true}) ? fromSourceAssets(model) : [])
]
