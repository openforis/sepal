import assert from 'node:assert/strict'
import {it} from 'node:test'

import {INVALID_RADAR_DATA_SETS} from '../collectionType.js'
import {configurationFindings, IMAGE_OUTPUT, PIXEL_OBSERVATIONS} from '../output/readiness.js'
import {recipeType} from '../recipeTypeRegistry.js'

it('allows a single ALOS-2 source for Time Series and refuses a mix with Sentinel-1', () => {
    const alos = {ALOS_2: ['ALOS_2']}
    for (const operation of [IMAGE_OUTPUT, PIXEL_OBSERVATIONS]) {
        assert.deepEqual(radarFindings('TIME_SERIES', alos, operation), [])
        assert.deepEqual(radarFindings('TIME_SERIES', {...alos, SENTINEL_1: ['SENTINEL_1']}, operation), [
            {code: INVALID_RADAR_DATA_SETS, mixed: true, path: ['model', 'sources', 'dataSets']}
        ])
    }
})

it('refuses ALOS-2 in producers that do not offer it', () => {
    for (const type of ['CCDC', 'PHENOLOGY', 'LANDTRENDR', 'CHANGE_ALERTS', 'PYEO_ALERTS']) {
        assert.deepEqual(radarFindings(type, {ALOS_2: ['ALOS_2']}), [
            {code: INVALID_RADAR_DATA_SETS, sensor: 'ALOS_2', path: ['model', 'sources', 'dataSets']}
        ], type)
        assert.deepEqual(radarFindings(type, {SENTINEL_1: ['SENTINEL_1']}), [], type)
    }
})

const radarFindings = (type, dataSets, operation = IMAGE_OUTPUT) =>
    configurationFindings(recipeType(type), {model: {sources: {dataSets}}}, operation, {recordsOf: () => []})
        .filter(({code}) => code === INVALID_RADAR_DATA_SETS)
