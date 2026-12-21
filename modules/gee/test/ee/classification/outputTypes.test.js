import assert from 'node:assert/strict'
import {beforeEach, describe, it} from 'node:test'

import {firstValueFrom} from 'rxjs'

import {withOutputBands} from '#sepal/ee/outputBands'

import {classificationOf, model, RANDOM_FOREST, resetState} from './numericEarthEngine.js'

// The types a Classification guarantees the bands it exports, declared so that a file export marks its missing pixels
// without building the image first (geoTiff.js). Execution is the real one; Earth Engine is the numeric stand-in of
// numericEarthEngine.js, whose casts set the type of a band.

beforeEach(() => resetState())

describe('the band types a Classification declares', () => {
    it('are those its class, probability and regression bands are cast to', async () => {
        const recipe = await classificationOf(model({classifier: RANDOM_FOREST}), undefined, withOutputBands({selection: ['class', 'probability_2', 'regression']}))

        const image = await firstValueFrom(recipe.getImage$())

        assert.deepEqual(recipe.getBandTypes(), Object.values(image.types))
    })

    it('are not declared for an export of the class probability, whose type is left to Earth Engine', async () => {
        const recipe = await classificationOf(model({classifier: RANDOM_FOREST}), undefined, withOutputBands({selection: ['class', 'class_probability']}))

        assert.equal(recipe.getBandTypes(), undefined)
    })
})
