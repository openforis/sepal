import _ from 'lodash'

import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {RADAR_BACKSCATTER_SCALE} from '#sepal/recipe/radar/collectionMeasures'
import {ALOS_2} from '#sepal/recipe/radar/sensors'

const defaultPresets = {
    conservative: {
        dateFormat: 1,
        minObservations: 6,
        chiSquareProbability: 0.99,
        minNumOfYearsScaler: 1.33,
        lambda: 20,
        maxIterations: 25000
    },

    moderate: {
        dateFormat: 1,
        minObservations: 6,
        chiSquareProbability: 0.9,
        minNumOfYearsScaler: 1.33,
        lambda: 20,
        maxIterations: 25000
    },

    aggressive: {
        dateFormat: 1,
        minObservations: 4,
        chiSquareProbability: 0.75,
        minNumOfYearsScaler: 1.33,
        lambda: 20,
        maxIterations: 25000
    }
}

const alos2Moderate = {
    dateFormat: 1,
    minObservations: 3,
    chiSquareProbability: 0.95,
    minNumOfYearsScaler: 1,
    // Scale Global Wetland Watch's ScanSAR lambda to the backscatter units CCDC consumes.
    lambda: 0.3 * RADAR_BACKSCATTER_SCALE,
    maxIterations: 10000
}

const alos2Presets = {
    conservative: {...alos2Moderate, minObservations: 4, chiSquareProbability: 0.99},
    moderate: alos2Moderate,
    aggressive: {...alos2Moderate, chiSquareProbability: 0.75}
}

export const breakDetectionPresets = dataSets =>
    radarCollectionSensor(dataSets) === ALOS_2 ? alos2Presets : defaultPresets

export const selectedBreakDetectionPreset = (options, dataSets) => {
    if (!_.isEmpty(options?.tmaskBands)) {
        return undefined
    }
    const saved = _.omit(options, 'tmaskBands')
    return Object.entries(breakDetectionPresets(dataSets))
        .find(([_name, preset]) => _.isEqual(preset, saved))?.[0]
}

export const breakDetectionForSourceChange = ({options, previous, next}) => {
    const nextPresets = breakDetectionPresets(next)
    if (breakDetectionPresets(previous) === nextPresets) {
        return undefined
    }
    const selected = selectedBreakDetectionPreset(options, previous)
    return nextPresets[selected]
}
