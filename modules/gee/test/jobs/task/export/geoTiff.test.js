import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {image} from '../../../ee/classification/numericEarthEngine.js'

// What a GeoTIFF file export writes, by the band types its producer guarantees: its pixel type, its missing pixels and
// the NoData tag naming them, and its region. Earth Engine is the numeric stand-in: four pixels per band, a masked pixel
// null, a cast or fill truncating and clamping integers and rounding to Float32 as Earth Engine does.

const {prepareGeoTiff} = await import('#gee/jobs/task/export/geoTiff')

const BELOW_FLOAT32 = -1e39
const UINT8 = {precision: 'int', min: 0, max: 255}
const INT16 = {precision: 'int', min: -32768, max: 32767}
const FLOAT32 = {precision: 'float'}

describe('a GeoTIFF export marked from the band types its producer declares', () => {
    it('stores a classification with valid class 0 as unsigned 16-bit, its missing pixels 65535', () => {
        const classification = image({class: [0, 3, null, 255]}).uint8()

        const exported = prepareGeoTiff({image: classification, bandTypes: [UINT8]})

        assert.deepEqual(exported.image.bands, {class: [0, 3, 65535, 255]})
        assert.deepEqual(exported.image.types, {class: {precision: 'int', min: 0, max: 65535}})
        assertMarked(exported, 65535)
    })

    it('keeps 8 bits for values that leave 255 free', () => {
        const classes = image({class: [0, 3, null, 10]}).cast({class: {precision: 'int', min: 0, max: 10}})

        const exported = prepareGeoTiff({image: classes, bandTypes: [{precision: 'int', min: 0, max: 10}]})

        assert.deepEqual(exported.image.bands, {class: [0, 3, 255, 10]})
        assert.deepEqual(exported.image.types, {class: UINT8})
        assertMarked(exported, 255)
    })

    it('widens a masked signed 16-bit mosaic to 32 bits, marking each band\'s own missing pixels', () => {
        const mosaic = image({red: [0, -32768, null, 32767], nir: [null, 1, 2, 3]}).int16()

        const exported = prepareGeoTiff({image: mosaic, bandTypes: [INT16, INT16]})

        assert.deepEqual(exported.image.bands, {red: [0, -32768, -2147483648, 32767], nir: [-2147483648, 1, 2, 3]})
        assert.deepEqual(exported.image.types.red, {precision: 'int', min: -2147483648, max: 2147483647})
        assertMarked(exported, -2147483648)
    })

    it('fills a regression\'s missing pixels with exactly the -1e39 its tag declares, its Float32 values widened to double exactly', () => {
        const regression = image({regression: [0, 0.1, null, -1875.5]}).float()

        const exported = prepareGeoTiff({image: regression, bandTypes: [FLOAT32]})

        assert.deepEqual(exported.image.bands, {regression: [0, Math.fround(0.1), BELOW_FLOAT32, -1875.5]})
        assert.deepEqual(exported.image.types, {regression: {precision: 'double'}})
        assertMarked(exported, BELOW_FLOAT32)
    })

    it('marks a classification exported beside its regression below every Float32', () => {
        const classification = image({class: [0, null, 2, 1]}).uint8().addBands(image({regression: [0, 0.5, null, 3]}).float())

        const exported = prepareGeoTiff({image: classification, bandTypes: [UINT8, FLOAT32]})

        assert.deepEqual(exported.image.bands, {class: [0, BELOW_FLOAT32, 2, 1], regression: [0, 0.5, BELOW_FLOAT32, 3]})
        assertMarked(exported, BELOW_FLOAT32)
    })

    it('marks a double median of signed 16-bit values with the integer below their range', () => {
        const type = {precision: 'double', min: -32768, max: 32767}
        const median = image({ndvi: [0, 1.5, null, -32768]}).cast({ndvi: type})

        const exported = prepareGeoTiff({image: median, bandTypes: [type]})

        assert.deepEqual(exported.image.bands, {ndvi: [0, 1.5, -32769, -32768]})
        assert.deepEqual(exported.image.types, {ndvi: {precision: 'double'}})
        assertMarked(exported, -32769)
    })

    it('keeps a bounded Float32 band Float32, marked with the integer below its range', () => {
        const type = {precision: 'float', min: -1, max: 1}
        const clamped = image({index: [0, -0.25, null, 1]}).cast({index: type})

        const exported = prepareGeoTiff({image: clamped, bandTypes: [type]})

        assert.deepEqual(exported.image.bands, {index: [0, -0.25, -2, 1]})
        assert.deepEqual(exported.image.types, {index: FLOAT32})
        assertMarked(exported, -2)
    })

    it('widens a bounded Float32 band to double where Float32 cannot hold the integer below its range', () => {
        const type = {precision: 'float', min: 16777220, max: 16777300}
        const large = image({count: [16777220, null, 16777300, 16777224]}).cast({count: type})

        const exported = prepareGeoTiff({image: large, bandTypes: [type]})

        assert.deepEqual(exported.image.bands, {count: [16777220, 16777219, 16777300, 16777224]})
        assert.deepEqual(exported.image.types, {count: {precision: 'double'}})
        assertMarked(exported, 16777219)
    })

    it('keeps a valid pixel at the lower bound of a Float32 band where no integer below that bound is exact', () => {
        const type = {precision: 'float', min: 2 ** 54, max: 2 ** 55}
        const large = image({value: [2 ** 54, null, 2 ** 55, 2 ** 54]}).cast({value: type})

        const exported = prepareGeoTiff({image: large, bandTypes: [type]})

        assert.deepEqual(exported.image.bands, {value: [2 ** 54, BELOW_FLOAT32, 2 ** 55, 2 ** 54]})
        assertMarked(exported, BELOW_FLOAT32)
    })

    it('stores signed 32-bit values as double, marked with the integer below their range', () => {
        const counts = image({count: [0, -2147483648, null, 2147483647]}).int32()

        const exported = prepareGeoTiff({image: counts, bandTypes: [{precision: 'int', min: -2147483648, max: 2147483647}]})

        assert.deepEqual(exported.image.bands, {count: [0, -2147483648, -2147483649, 2147483647]})
        assert.deepEqual(exported.image.types, {count: {precision: 'double'}})
        assertMarked(exported, -2147483649)
    })

    it('exports double bands without a declared range unmarked, as any value may be theirs', () => {
        const unbounded = image({value: [0, 0.5, null, -1e300]})

        const exported = prepareGeoTiff({image: unbounded, bandTypes: [{precision: 'double'}]})

        assert.deepEqual(exported.image.bands, {value: [0, 0.5, null, -1e300]})
        assertUnmarked(exported)
    })

    it('takes the export region from the image before its missing pixels are filled', () => {
        const exported = prepareGeoTiff({image: image({class: [0, null, 1, 2]}).uint8(), bandTypes: [UINT8]})

        assert.equal(exported.region, 'aoi')
    })

    it('keeps a region it is given', () => {
        const exported = prepareGeoTiff({image: image({class: [0, null, 1, 2]}).uint8(), region: 'bounds', bandTypes: [UINT8]})

        assert.equal(exported.region, 'bounds')
    })
})

describe('a GeoTIFF export whose producer declares no band types', () => {
    it('is exported unmarked, as earlier releases', () => {
        const exported = prepareGeoTiff({image: image({class: [0, null, 1, 2]}).uint8()})

        assert.deepEqual(exported.image.bands, {class: [0, null, 1, 2]})
        assert.equal(exported.region, 'aoi')
        assertUnmarked(exported)
    })
})

describe('a GeoTIFF export given its marker', () => {
    it('fills missing pixels with the marker and tags it, in the largest type of its bands', () => {
        const median = image({ndvi: [0, null, 1.5, -32768]}).cast({ndvi: {precision: 'double', min: -32768, max: 32767}})

        const exported = prepareGeoTiff({image: median, noData: -32769})

        assert.deepEqual(exported.image.bands, {ndvi: [0, -32769, 1.5, -32768]})
        assert.equal(exported.region, 'aoi')
        assertMarked(exported, -32769)
    })

    it('leaves missing pixels unmarked when told there is none, as earlier releases', () => {
        const exported = prepareGeoTiff({image: image({ndvi: [0, null, 1, 2]}).int16(), noData: null, bandTypes: [INT16]})

        assert.deepEqual(exported.image.bands, {ndvi: [0, null, 1, 2]})
        assertUnmarked(exported)
    })

    it('leaves files of another format unmarked', () => {
        const exported = prepareGeoTiff({image: image({ndvi: [0, null, 1, 2]}).int16(), fileFormat: 'TFRecord', bandTypes: [INT16]})

        assert.deepEqual(exported.image.bands, {ndvi: [0, null, 1, 2]})
        assert.equal(exported.fileFormat, 'TFRecord')
        assertUnmarked(exported)
    })
})

const assertMarked = ({fileFormat, formatOptions, noData}, marker) =>
    assert.deepEqual({fileFormat, formatOptions, noData}, {fileFormat: 'GeoTIFF', formatOptions: {noData: marker}, noData: marker})

const assertUnmarked = ({formatOptions, noData}) =>
    assert.deepEqual({formatOptions, noData}, {formatOptions: undefined, noData: null})
