import assert from 'node:assert/strict'
import {describe, it, mock} from 'node:test'

import {firstValueFrom} from 'rxjs'

// What a Radar Mosaic's catalogue answers: its configuration's declared output, however it was asked. Which bands
// execution builds for a request is the live verifier's (verify/radarMosaicOutputBands.mjs).

mock.module('#sepal/ee/ee', {
    exports: {
        default: {}
    }
})

const {RADAR_MOSAIC_BANDS} = await import('#sepal/recipe/type/radarMosaic')
const {default: mosaic} = await import('#sepal/ee/radar/mosaic')

const POINT_IN_TIME = RADAR_MOSAIC_BANDS.POINT_IN_TIME.map(({name}) => name)
const TIME_SCAN = RADAR_MOSAIC_BANDS.TIME_SCAN.map(({name}) => name)

describe('the bands a Radar Mosaic reports', () => {
    for (const [scenario, args] of [
        ['nothing', undefined],
        ['an empty selection', {selection: []}],
        ['bands depending on no harmonic', {selection: ['VV_min', 'NDCV']}],
        ['one polarisation\'s harmonics, out of order', {selection: ['VH_const', 'VV_min']}]
    ]) {
        it(
            `are every band of a time scan, whatever it is asked for: ${scenario}`,
            async () => {
                assert.deepEqual(
                    await reportedBands(radar({fromDate: '2023-01-01', toDate: '2024-01-01'}), args),
                    TIME_SCAN
                )
            }
        )
    }

    it('are the point in time\'s own for a target date', async () => {
        assert.deepEqual(
            await reportedBands(radar({targetDate: '2023-06-01'}), {selection: ['VV']}),
            POINT_IN_TIME
        )
    })

    // Execution composites around the target date whatever else is stated, and runs no date validation.
    it('are the point in time\'s for a recipe stating a target date beside a period', async () => {
        assert.deepEqual(
            await reportedBands(radar({targetDate: '2023-06-01', fromDate: '2023-01-01', toDate: '2024-01-01'})),
            POINT_IN_TIME
        )
    })

    it('reports the ALOS-2 backscatter and ratio for a point in time', async () => {
        assert.deepEqual(
            await reportedBands(radar({targetDate: '2024-06-01'}, 'ALOS_2')),
            ['HH', 'HV', 'ratio_HH_HV', 'orbit', 'dayOfYear', 'daysFromTarget']
        )
    })

    it('reports ALOS-2 statistics and harmonics for a time scan', async () => {
        assert.deepEqual(
            await reportedBands(radar({fromDate: '2024-01-01', toDate: '2025-01-01'}, 'ALOS_2')),
            [
                'HH_min', 'HH_max', 'HH_mean', 'HH_std', 'HH_med',
                'HV_min', 'HV_max', 'HV_mean', 'HV_std', 'HV_med',
                'ratio_HH_med_HV_med', 'HH_cv', 'HV_cv', 'NDCV', 'orbit',
                'HH_phase', 'HH_amp', 'HH_res', 'HH_const', 'HH_t',
                'HV_phase', 'HV_amp', 'HV_res', 'HV_const', 'HV_t'
            ]
        )
    })

    it('are a time scan\'s for a recipe stating no dates, which fails only when run', async () => {
        assert.deepEqual(await reportedBands(radar({})), TIME_SCAN)
    })
})

// The same default is what the rest of the factory reads, so it has to be a selection rather than nothing.
it('accepts an operation that states no selection', async () => {
    assert.notEqual(
        await firstValueFrom(mosaic(radar({fromDate: '2023-01-01', toDate: '2024-01-01'}), {}).getVisParams$()),
        undefined
    )
})

const radar = (dates, sensor) => ({model: {aoi: {}, dates, options: {}, ...sensor && {sources: {sensor}}}})

const reportedBands = (recipe, args) => firstValueFrom(mosaic(recipe, args).getBands$())
