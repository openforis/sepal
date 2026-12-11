import {describe, expect, it} from 'vitest'

import {breakDetectionForSourceChange, breakDetectionPresets, selectedBreakDetectionPreset} from '~/app/home/body/process/recipe/ccdc/breakDetection'

const alos2 = {ALOS_2: ['ALOS_2']}
const sentinel1 = {SENTINEL_1: ['SENTINEL_1']}

describe('changing the CCDC sensor', () => {
    it.each([
        [sentinel1, {minObservations: 6, chiSquareProbability: 0.9, minNumOfYearsScaler: 1.33, lambda: 20, maxIterations: 25000}],
        [alos2, {minObservations: 3, chiSquareProbability: 0.95, minNumOfYearsScaler: 1, lambda: 30, maxIterations: 10000}]
    ])('uses the Moderate break-detection settings for %j', (dataSets, options) => {
        expect(breakDetectionPresets(dataSets).moderate).toEqual({dateFormat: 1, ...options})
    })

    it('keeps the selected detection preset and uses its ALOS-2 settings', () => {
        const options = breakDetectionPresets(sentinel1).conservative
        const applied = breakDetectionForSourceChange({options, previous: sentinel1, next: alos2})

        expect(applied).toMatchObject({minObservations: 4, chiSquareProbability: 0.99, minNumOfYearsScaler: 1, lambda: 30})
        expect(selectedBreakDetectionPreset(applied, alos2)).toBe('conservative')
        expect(breakDetectionForSourceChange({options: applied, previous: alos2, next: sentinel1})).toEqual(options)
    })

    it('leaves custom settings in place across a sensor switch', () => {
        const options = {...breakDetectionPresets(sentinel1).moderate, lambda: 8}

        expect(breakDetectionForSourceChange({options, previous: sentinel1, next: alos2})).toBeUndefined()
    })
})
