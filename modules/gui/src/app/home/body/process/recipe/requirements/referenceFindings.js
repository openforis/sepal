import {INSUFFICIENT_INPUT_BANDS, UNDERIVABLE_INPUT_INDEX} from '#sepal/recipe/bandSets'
import {MISSING_INPUT_BAND, NON_IMAGE_OUTPUT} from '#sepal/recipe/output/diagnostic'
import {CLASSIFIER, TRAINING_DATA, UNDECLARED_OPERATION} from '#sepal/recipe/output/readiness'
import {MULTIPLE_CLASSIFIER_INPUTS} from '#sepal/recipe/type/classification'

// Configuration findings and band-set refusals can establish a defect in the recipe itself. A use restriction or
// other operation-specific refusal points to the recipe that uses it (the preceding entry in recipePath).
export const establishesOwnDefect = finding =>
    !restrictionOf(finding) && (!finding.operation || IMAGE_BAND_SET_REFUSALS.includes(finding.code))

export const restrictionOf = finding => {
    switch (finding.code) {
        case MULTIPLE_CLASSIFIER_INPUTS:
            return 'multipleClassifierInputs'
        case UNDECLARED_OPERATION:
            return UNDECLARED[finding.operation]
        case NON_IMAGE_OUTPUT:
            return 'providesNoImage'
        default:
            return null
    }
}

const UNDECLARED = {
    [TRAINING_DATA]: 'providesNoTrainingData',
    [CLASSIFIER]: 'providesNoClassifier'
}

// Refused by its image's description, and judged for CLASSIFIER as configuration (inputBandSetRequirements).
const IMAGE_BAND_SET_REFUSALS = [MISSING_INPUT_BAND, UNDERIVABLE_INPUT_INDEX, INSUFFICIENT_INPUT_BANDS]
