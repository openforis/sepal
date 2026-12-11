import ee from '#sepal/ee/ee'

import {castToLargest} from './castToLargest.js'

// A GeoTIFF file export's pixel type, its missing pixels and the NoData tag naming them: one marker per file, which
// every band stores exactly and none of them holds as a value. The export region is the image's own, taken before
// missing pixels are filled, as filling leaves the image unbounded.
//
// noData is the marker a caller proves its bands never hold (Time Series indicators, by how they are stored); null
// leaves missing pixels unmarked, as earlier releases wrote them. Otherwise the marker is chosen from bandTypes, the
// types its producer guarantees its bands. Nothing is read of Earth Engine: reading the types would build
// the image interactively, training a classifier, before the export starts. Without declared types, or types that
// leave no safe marker, the export is unmarked (noData null).
export const prepareGeoTiff = ({image, region, noData, bandTypes, fileFormat}) => {
    const exportRegion = region || image.geometry()
    const encoding = isGeoTiff(fileFormat) && noData !== null
        ? noData === undefined ? bandTypes && encodingOf(bandTypes) : {noData}
        : null
    return encoding
        ? {
            image: marked(image, encoding),
            region: exportRegion,
            fileFormat: 'GeoTIFF',
            formatOptions: {noData: encoding.noData},
            noData: encoding.noData
        }
        : {image: castToLargest(image), region: exportRegion, fileFormat, noData: null}
}

const isGeoTiff = fileFormat =>
    fileFormat === undefined || /^geo_?tiff$/i.test(fileFormat)

// Cast before the fill, so each band can hold the marker when it is filled in.
const marked = (image, {noData, pixelType}) =>
    pixelType
        ? cast(image, pixelType).unmask({value: fill(noData, pixelType), sameFootprint: false})
        : castToLargest(image.unmask({value: noData, sameFootprint: false}))

// Earth Engine reads a whole number given to unmask as a 64-bit integer, saturating -1e39 at the 64-bit minimum, so a
// double file is filled from a double constant parsed from the marker's decimal form.
const fill = (noData, {precision}) =>
    precision === 'double' ? ee.Image.constant(ee.Number.parse(String(noData)).double()) : noData

const cast = (image, {precision, min = null, max = null}) => {
    const pixelType = ee.PixelType({precision, minValue: min, maxValue: max})
    return image.cast(ee.Dictionary.fromLists(image.bandNames(), ee.List.repeat(pixelType, image.bandNames().size())))
}

// Below every finite Float32 value, with a short decimal form, so the tag Earth Engine writes reads back as the value.
const BELOW_FLOAT32 = -1e39
const FLOAT32_EXACT_INTEGER = 2 ** 24

// The GeoTIFF integer types a marker may widen to, smallest first; an unsigned file stays unsigned. Int8 is left out:
// older readers take it for Byte.
const UNSIGNED_TYPES = [{min: 0, max: 255}, {min: 0, max: 65535}, {min: 0, max: 4294967295}]
const SIGNED_TYPES = [{min: -32768, max: 32767}, {min: -2147483648, max: 2147483647}]

// A declared range bounds every value of its band: integer types always have one, floating-point types where the
// producer clamps or composes integers. The marker lies outside the range of every band.
const encodingOf = bandTypes => {
    if (!bandTypes.length) {
        return null
    }
    const integers = bandTypes.filter(({precision}) => precision === 'int')
    const integerExtent = Math.max(0, ...integers.flatMap(({min, max}) => [Math.abs(min), max]))
    if (integerExtent > Number.MAX_SAFE_INTEGER) {
        return null
    }
    const bounded = bandTypes.filter(isBounded)
    const lo = Math.min(...bounded.map(({min}) => min))
    const hi = Math.max(...bounded.map(({max}) => max))
    const integer = integers.length === bandTypes.length && integerEncoding(lo, hi)
    if (integer) {
        return integer
    }
    if (bandTypes.some(type => type.precision === 'double' && !isBounded(type))) {
        // Any finite double may be a value. A NaN marker is not yet established (Earth Engine takes the marker as a
        // JSON number).
        return null
    }
    const float = integers.length < bandTypes.length
        && !bandTypes.some(({precision}) => precision === 'double')
        && integerExtent <= FLOAT32_EXACT_INTEGER
    return boundedEncoding({bounded: bounded.length === bandTypes.length, lo, float}) ?? belowFloat32(lo)
}

const integerEncoding = (lo, hi) =>
    (lo >= 0 ? UNSIGNED_TYPES : SIGNED_TYPES)
        .filter(type => type.min <= lo && hi <= type.max)
        .map(type => ({type, noData: freeExtreme(type, lo, hi)}))
        .filter(({noData}) => noData !== undefined)
        .map(({type, noData}) => ({pixelType: {precision: 'int', ...type}, noData}))[0]

// The type's minimum for a signed type, its maximum for an unsigned one, or the other where that is taken.
const freeExtreme = (type, lo, hi) => {
    const extremes = type.min < 0 ? [type.min, type.max] : [type.max, type.min]
    return extremes.find(extreme => extreme < lo || extreme > hi)
}

// The integer below the range, in Float32 where every value and the marker are stored exactly, else in double. Beyond
// 2^53 the integer below rounds back to the bound itself, which leaves none.
const boundedEncoding = ({bounded, lo, float}) => {
    const noData = Math.floor(lo) - 1
    if (!bounded || !(noData < lo)) {
        return null
    }
    if (float && Math.fround(noData) === noData) {
        return {pixelType: {precision: 'float'}, noData}
    }
    return Number.isSafeInteger(noData) ? {pixelType: {precision: 'double'}, noData} : null
}

// Float32 values widen to double exactly, below which they leave room for a marker. lo is that of the bounded bands.
const belowFloat32 = lo =>
    lo > BELOW_FLOAT32 ? {pixelType: {precision: 'double'}, noData: BELOW_FLOAT32} : null

const isBounded = ({min, max}) =>
    Number.isFinite(min) && Number.isFinite(max)
