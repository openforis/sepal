import {describe, expect, it} from 'vitest'

import {maskableImage, maskImage} from '~/app/home/body/process/recipe/masking/panels/inputImage/recipeSection'
import timeSeries from '~/app/home/body/process/recipe/timeSeries/timeSeries'
import {submitRetrieveRecipeTask} from '~/app/home/body/process/recipe/timeSeries/timeSeriesRecipe'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {useRetrieveDelivery} from '../retrieve/retrieveDelivery.test.fixtures'

// What a time series is used for, which declaring its count map must leave as it was: it is kept out of other
// recipes' source pickers, and its Retrieve downloads a measure of its collection to SEPAL. Through the real
// registration and the real task submission; only the task service is replaced.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
const delivery = useRetrieveDelivery()

describe('a time series', () => {
    it('is offered to a Masking neither as the image to mask nor as its mask', () => {
        const registration = timeSeries()

        expect(maskableImage(registration, {type: 'TIME_SERIES'})).toBe(false)
        expect(maskImage(registration)).toBe(false)
    })

    it('downloads the indicators its Retrieve names to SEPAL, with the additional outputs it names, from its collection', () => {
        const recipe = {
            id: 'time-series-1',
            type: 'TIME_SERIES',
            title: 'Observations',
            model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}}},
            ui: {retrieveOptions: {bands: ['ndvi', 'evi'], additionalOutputs: ['SITS'], scale: 30, tileSize: 2}}
        }

        submitRetrieveRecipeTask(recipe)

        expect(delivery.tasks).toEqual([expect.objectContaining({
            operation: 'timeseries.download',
            params: expect.objectContaining({
                title: 'process.retrieve.form.task.SEPAL',
                image: {bands: ['ndvi', 'evi'], additionalOutputs: ['SITS'], scale: 30, tileSize: 2, recipe, indicators: ['ndvi', 'evi']}
            })
        })])
    })
})
