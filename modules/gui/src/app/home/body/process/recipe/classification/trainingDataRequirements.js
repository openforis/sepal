import _ from 'lodash'

import {INVALID_GEDI_CALIBRATION} from '#sepal/recipe/regression/gediCalibration'
import {AMBIGUOUS_TRAINING_FEATURES, INSUFFICIENT_TRAINING_SAMPLES, MISSING_TRAINING_FEATURES, NO_TRAINING_DATA} from '#sepal/recipe/trainingData'
import {TRAINING_DATA_SOURCE} from '#sepal/recipe/type/classification'
import {IMAGE_OUTPUT} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {msg} from '~/translate'

import {describeFeedback, feedbackMessage, feedbackText, joinFeedback, recipeReference} from '../requirements/feedbackMessage'
import {listed} from '../requirements/fieldRequirement'
import {causesOf, referenceFeedback, unsuitabilityMessage} from '../requirements/referenceFeedback'

// What Classification and Regression need of their training data, as their shared output declarations refuse it
// (lib/js/shared/src/recipe/trainingData.js): a classifier that is trained has something to train on. The output read
// judges it (sourceRequirements.js), so the Training data section and the operations over the output say what that read
// establishes, of the training data as a whole - and, where a data set reuses another recipe's training data, which
// that recipe cannot produce (TRAINING_DATA), at that data set, naming the recipe whose own sections say why; and where
// a recipe in its reuse storing points has no input image supplying a feature this recipe trains on, or more than one
// band matching it, at that data set, naming that recipe, the features, the bands a missing derived one is built of and
// the bands in conflict. Those are said in the data set's editor too, beside the recipe it reuses
// (REUSED_RECIPE_EDITOR), as one instruction naming the recipes at fault (`referenceFeedback`) - after what is wrong,
// where that is known. A name this recipe's own input images give more than once is said at those images
// (inputImageryRequirements.js).
//
// No training data at all, where the classifier is trained, is set-up not yet done rather than a data set that cannot be
// used (`incomplete`): it holds the operations as any finding does, the Training data panel says how to add some
// (`missing`, a message key), and its toolbar button is marked as unfinished, saying the same - as is Classification's
// collection button, from the same section mark, where collecting is what to do next (classificationToolbar.jsx). So is
// Classification's training data lacking what its classifier's training needs of its points (INSUFFICIENT_TRAINING_SAMPLES),
// said of the same list, naming the classes concerned as its legend labels them.

export const TRAINING_DATA = {id: 'trainingData', label: 'process.classification.panel.trainingData.button'}

// The item of the Training data section that no training data at all is said of: the list of data sets as a whole.
export const TRAINING_DATA_LIST = 'dataSets'

// The editor of one data set (trainingDataSet.jsx), judged as the recipe built from that data set alone, as edited: what is
// said of the recipe it reuses is said beside it, about the recipe now chosen, and what other data sets reuse stays on
// their own items, as the repair - the recipe at fault fixed, or another selected. What it confirms holds Apply, by the
// form's own submission (recipeFormPanel.jsx): another recipe, Cancel, and Close of a data set opened unchanged stay
// open, and what is still being read, or cannot be, holds nothing.
const REUSED_RECIPE_EDITOR = {
    panel: 'trainingDataSet',
    input: 'recipe',
    explain: true,
    candidate: (recipe, dataSet) => ({
        ...recipe,
        model: {...recipe.model, trainingData: {...recipe.model.trainingData, dataSets: [dataSet]}}
    }),
    // A recipe unsuitable for this use is explained with its repair (referenceFeedback.js); one that needs attention by
    // itself gets the repair alone.
    message: findings => feedbackText(reusedEditorMessage(findings)),
    messageContent: reusedEditorMessage
}

function reusedEditorMessage({referenceFeedback}) {
    const unsuitability = unsuitabilityMessage(referenceFeedback)
    const causes = causesOf(referenceFeedback)
    return joinFeedback([unsuitability, (causes.length || !unsuitability) && repairMessage({origins: causes})])
}

// What a reused recipe lacks, or holds more than once, is said before the repair; that a reused recipe needs attention,
// the repair says itself.
const FEATURES_EDITOR = {
    ...REUSED_RECIPE_EDITOR,
    message: findings => feedbackText(featuresEditorMessage(findings)),
    messageContent: featuresEditorMessage
}

function featuresEditorMessage({message, messageContent, referenceFeedback}) {
    return joinFeedback([messageContent || message, repairMessage(referenceFeedback)])
}

// Classification's, whose points can also be collected on its map, and are of its legend's classes, and Regression's.
export const classificationTrainingDataRequirements = [
    ...trainingDataRequirements('process.classification.panel.trainingData.missing'),
    {
        id: INSUFFICIENT_TRAINING_SAMPLES,
        section: TRAINING_DATA,
        requirement: {id: INSUFFICIENT_TRAINING_SAMPLES, describe: diagnostic => ({message: insufficientSamplesMessage(diagnostic), details: []})},
        summary: ([{ownVerdict: {diagnostic}}]) => insufficientSamplesMessage(diagnostic),
        outputDiagnostics: {
            codes: [INSUFFICIENT_TRAINING_SAMPLES],
            itemOf: (_finding, recipe) => ({...trainingDataList(), classLabels: classLabelsOf(recipe)})
        },
        operations: [IMAGE_OUTPUT],
        incomplete: true
    }
]

// Regression's, whose GEDI calibrations can hold settings execution cannot use, said at the data set holding them.
export const regressionTrainingDataRequirements = [
    ...trainingDataRequirements('process.regression.panel.trainingData.missing'),
    {
        id: INVALID_GEDI_CALIBRATION,
        section: TRAINING_DATA,
        requirement: {
            id: INVALID_GEDI_CALIBRATION,
            describe: () => ({message: msg('process.regression.panel.trainingData.invalidCalibration'), details: []})
        },
        summary: () => msg('process.regression.panel.trainingData.invalidCalibration'),
        outputDiagnostics: {
            codes: [INVALID_GEDI_CALIBRATION],
            itemOf: ({path}, recipe) => dataSetItem(recipe, path)
        },
        operations: [IMAGE_OUTPUT]
    }
]

function trainingDataRequirements(missing) {
    return [{
        id: NO_TRAINING_DATA,
        section: TRAINING_DATA,
        requirement: {id: NO_TRAINING_DATA, describe: () => ({message: msg(missing), details: []})},
        summary: () => msg(missing),
        outputDiagnostics: {
            codes: [NO_TRAINING_DATA],
            itemOf: () => trainingDataList()
        },
        operations: [IMAGE_OUTPUT],
        incomplete: true
    },
    {
        id: MISSING_TRAINING_FEATURES,
        section: TRAINING_DATA,
        requirement: {
            id: MISSING_TRAINING_FEATURES,
            describe: ({diagnostics, item}) => ({
                ...describeFeedback(missingFeaturesMessage(diagnostics, item)),
                details: [],
                referenceFeedback: providersOf(diagnostics, item)
            })
        },
        summary: reads => feedbackText(missingFeaturesSummary(reads)),
        summaryContent: reads => missingFeaturesSummary(reads),
        outputDiagnostics: {
            codes: [MISSING_TRAINING_FEATURES],
            itemOf: ({path}, recipe, {recipeNames}) => {
                const item = dataSetItem(recipe, path)
                return item && {...item, recipeNames}
            }
        },
        editor: FEATURES_EDITOR,
        operations: [IMAGE_OUTPUT]
    },
    {
        id: AMBIGUOUS_TRAINING_FEATURES,
        section: TRAINING_DATA,
        requirement: {
            id: AMBIGUOUS_TRAINING_FEATURES,
            describe: ({diagnostics, item}) => ({
                ...describeFeedback(ambiguousFeaturesMessage(diagnostics, item)),
                details: [],
                referenceFeedback: providersOf(diagnostics, item)
            })
        },
        summary: reads => feedbackText(ambiguousFeaturesSummary(reads)),
        summaryContent: reads => ambiguousFeaturesSummary(reads),
        outputDiagnostics: {
            codes: [AMBIGUOUS_TRAINING_FEATURES],
            itemOf: ({path}, recipe, {recipeNames}) => {
                const item = dataSetItem(recipe, path)
                return item && {...item, recipeNames}
            }
        },
        editor: FEATURES_EDITOR,
        operations: [IMAGE_OUTPUT]
    },
    {
        ...referenceFeedback({
            section: TRAINING_DATA,
            roles: [TRAINING_DATA_SOURCE],
            itemOf: ({path}, recipe) => dataSetItem(recipe, path)
        }),
        editor: REUSED_RECIPE_EDITOR
    }]
}

const trainingDataList = () => ({
    id: TRAINING_DATA_LIST,
    path: ['model', 'trainingData', 'dataSets'],
    label: feedbackMessage(TRAINING_DATA.label)
})

// What the classifier needs of the training points and they lack, naming the classes concerned by their legend labels,
// or values where they have none.
const insufficientSamplesMessage = ({diagnostics, item: {classLabels}}) => diagnostics
    .map(({need, classes, minimum}) => msg(`process.classification.panel.trainingData.insufficient.${need}`, {
        classes: listed(classes.map(value => classLabels[value] || String(value)), 'process.source.segments.andMore'),
        minimum
    }))
    .join(' ')

const classLabelsOf = recipe => Object.fromEntries((recipe.model?.legend?.entries || [])
    .filter(({label}) => typeof label === 'string' && label.trim())
    .map(({value, label}) => [value, label]))

// Each recipe reused through a data set whose samples lack features, by name, those features, and the bands each derived
// one is built of.
const missingFeaturesSummary = reads => joinFeedback(reads.map(({ownVerdict: {diagnostic}}) => missingFeaturesMessage(diagnostic.diagnostics, diagnostic.item)))
const ambiguousFeaturesSummary = reads => joinFeedback(reads.map(({ownVerdict: {diagnostic}}) => ambiguousFeaturesMessage(diagnostic.diagnostics, diagnostic.item)))

const missingFeaturesMessage = (diagnostics, {recipeNames}) => joinFeedback(diagnostics
    .map(({provider, features, requires = {}}) => joinFeedback([
        feedbackMessage('process.classification.panel.trainingData.missingFeatures', {
            recipe: recipeReference(provider, recipeNames[provider] || provider),
            features: listed(features, 'process.source.segments.andMore')
        }),
        ...Object.entries(requires).map(([feature, bands]) => msg('process.classification.panel.trainingData.derivedFeature', {
            feature,
            bands: bands.join(', ')
        }))
    ])))

// Each recipe reused through a data set more than one band of whose input images matches a feature, by name, each such
// feature and the bands matching it, input by input, as that recipe spells them.
const ambiguousFeaturesMessage = (diagnostics, {recipeNames}) => joinFeedback(diagnostics
    .map(({provider, conflicts = []}) => feedbackMessage('process.classification.panel.trainingData.ambiguousFeatures', {
        recipe: recipeReference(provider, recipeNames[provider] || provider),
        conflicts: conflicts.map(({feature, inputs}) => msg('process.classification.panel.trainingData.conflict', {
            feature,
            inputs: inputs.map(({imageIndex, bands}) => msg('process.classification.panel.trainingData.conflictInput', {
                input: imageIndex + 1,
                bands: bands.join(', ')
            })).join('; ')
        })).join('; ')
    })))

const repairMessage = ({origins}) => feedbackMessage('process.classification.panel.trainingData.reusedRecipe.repair', {
    recipes: joinFeedback(origins.map(({id, name}) => recipeReference(id, name)), ', '),
    count: origins.length
})

// The recipes in a reuse whose samples lack features, as the recipes at fault (referenceFeedback.js).
const providersOf = (diagnostics, {recipeNames}) => {
    const providers = _.uniq(diagnostics.map(({provider}) => provider))
        .map(id => ({id, name: recipeNames[id] || id}))
    return {reference: providers[0], origins: providers}
}

// The data set a path locates, by its dataSetId, named as the training data list names it.
const dataSetItem = (recipe, path) => {
    const [model, trainingData, dataSets, index] = path || []
    const located = model === 'model' && trainingData === 'trainingData' && dataSets === 'dataSets' && index >= 0
    const dataSet = located ? recipe.model?.trainingData?.dataSets?.[index] : null
    return dataSet
        ? {id: dataSet.dataSetId, path: ['model', 'trainingData', 'dataSets', index], label: dataSet.name}
        : null
}
