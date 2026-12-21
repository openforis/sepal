import assert from 'node:assert/strict'
import {it, mock} from 'node:test'

import {firstValueFrom, of} from 'rxjs'

let fit
mock.module('#sepal/ee/ee', {exports: {default: {
    Image: image => image,
    ImageCollection: () => ({sort: () => []}),
    List: {sequence: () => []},
    Reducer: {max: () => 'max'},
    Algorithms: {TemporalSegmentation: {LandTrendr: () => fit}}
}}})
mock.module('#sepal/ee/aoi', {exports: {toGeometry$: () => of('aoi')}})
mock.module('#sepal/ee/timeSeries/collection', {exports: {getCollection$: () => of(null)}})

const {default: landTrendr} = await import('#sepal/ee/timeSeries/landTrendr')

for (const [name, sources, thresholds, magnitudes, expectedMask] of [
    ['optical stored units', {dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'}, {minMagnitude: 1200, radarMinMagnitude: 3},
        [0, 3, 1199, 1200, 1201], [false, false, false, false, true]],
    ['Sentinel-1 dB', {dataSets: {SENTINEL_1: ['SENTINEL_1']}, index: 'VV'}, {minMagnitude: 1200, radarMinMagnitude: 3},
        [0, 2, 3, 4], [false, false, false, true]],
    ['ALOS-2 dB', {dataSets: {ALOS_2: ['ALOS_2']}, index: 'HH'}, {minMagnitude: 1200, radarMinMagnitude: 3},
        [0, 2, 3, 4], [false, false, false, true]],
    ['legacy radar with only an optical threshold', {dataSets: {SENTINEL_1: ['SENTINEL_1']}, index: 'VV'}, {minMagnitude: 1200},
        [0, 2, 3, 4], [false, true, true, true]]
]) {
    it(`masks changes at or below the threshold in ${name}`, async () => {
        fit = fitWithOneSegmentPerPixel(magnitudes)
        const recipe = {model: {
            aoi: {},
            dates: {startYear: 2020, endYear: 2021},
            sources,
            landTrendrOptions: {changeDirection: 'GREATEST', ...thresholds}
        }}

        const {mask} = await firstValueFrom(landTrendr(recipe, {selection: ['mag']}).getImage$())

        assert.deepEqual(mask, expectedMask)
    })
}

// Supply the ranked changes of a completed fit. The real builder still constructs and applies the change-map mask.
const fitWithOneSegmentPerPixel = magnitudes => {
    const same = () => image
    const image = {
        select: same,
        arraySlice: same,
        arrayMask: same,
        subtract: same,
        add: same,
        toInt16: same,
        abs: same,
        arrayLength: () => ({gt: () => ({and: significance => significance})}),
        arrayReduce: () => ({arrayGet: () => ({gt: threshold => magnitudes.map(value => value > threshold)})}),
        eq: same,
        arrayGet: same,
        rename: same,
        multiply: same,
        divide: same,
        addBands: same,
        updateMask: mask => ({select: () => ({clip: () => ({mask})})})
    }
    return image
}
