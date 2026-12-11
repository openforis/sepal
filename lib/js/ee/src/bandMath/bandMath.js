import _ from 'lodash'
import {forkJoin, map, of, switchMap} from 'rxjs'

import ee from '#sepal/ee/ee'
import imageFactory from '#sepal/ee/imageFactory'
import {withOutputBands} from '#sepal/ee/outputBands'
import {bandMathOutputNames, outputBandName} from '#sepal/recipe/type/bandMath'

const bandMath = ({model}, {selection: selectedBands} = {selection: []}) => {
    const images = model.inputImagery.images
    const calculations = model.calculations.calculations
    const allImages = [...images, ...calculations]
    const outputImages = model.outputBands.outputImages

    const evaluateFunction = (calculation, eeImageById) => {
        const sourceEEImage = ee.Image([
            calculation.usedBands.map(({imageId, name}) => {
                return eeImageById[imageId].select(name)
            })
        ])
        return sourceEEImage
            .reduce(ee.Reducer[calculation.reducer]())
    }

    const evaluateExpression = (calculation, eeImageById) => {
        const eeImageByName = _.mapKeys(eeImageById, (_eeImage, imageId) =>
            allImages.find(image => image.imageId === imageId).name
        )
        return ee.Image()
            .expression(calculation.expression, {
                E: Math.E,
                LN10: Math.LN10,
                LN2: Math.LN2,
                LOG10E: Math.LOG10E,
                LOG2E: Math.LOG2E,
                PI: Math.PI,
                SQRT1_2: Math.SQRT1_2,
                SQRT2: Math.SQRT2,
                ...eeImageByName
            })
    }

    const getGeometry$ = () => imageFactory(images[0]).getGeometry$()

    const getImage$ = () => {
        return forkJoin(images.reduce(
            (eeImage$ById, image) => {
                const selection = image.includedBands.map(({name}) => name)
                const eeImage$ = imageFactory(image, withOutputBands({selection})).getImage$().pipe(
                    map(image => image.select(selection))
                )
                eeImage$ById[image.imageId] = eeImage$
                return eeImage$ById
            },
            {}
        )).pipe(
            map(eeImageById =>
                calculations.reduce(
                    (eeImageById, calculation) => {
                        const outputNames = calculation.includedBands.map(({name}) => name)
                        const eeImage = calculation.type === 'FUNCTION'
                            ? evaluateFunction(calculation, eeImageById)
                            : evaluateExpression(calculation, eeImageById)
                        const eeImageRenamed = eeImage.rename(outputNames)
                        const eeImageCasted = calculation.dataType === 'auto'
                            ? eeImageRenamed
                            : eeImageRenamed.cast(ee.Dictionary.fromLists(
                                outputNames,
                                Array(outputNames.length).fill(calculation.dataType)
                            ))
                        
                        eeImageById[calculation.imageId] = eeImageCasted.rename(outputNames)
                        return eeImageById
                    },
                    eeImageById
                )
            ),
            map(eeImageById => {
                const images = outputImages.map(({imageId, outputBands}) =>
                    eeImageById[imageId].select(
                        outputBands.map(({name}) => name),
                        outputBands.map(outputBandName)
                    )
                )
                return ee.Image(images)
                    .select(selectedBands?.length ? selectedBands : '.*')
            }),
            switchMap(image => getGeometry$().pipe(
                map(geometry => {
                    if (!geometry) {
                        throw new Error('Band Math first input geometry is unavailable.')
                    }
                    // The same first-input boundary serves the outline, bounds and output. An unbounded
                    // boundary imposes no restriction (EE refuses clip on it); never substitute other inputs.
                    return ee.Image(ee.Algorithms.If(geometry.isUnbounded(), image, image.clip(geometry)))
                })
            ))
        )
    }

    return {
        getImage$,
        // The declaration's output names, read from the configuration alone.
        getBands$() {
            return of(bandMathOutputNames(model))
        },
        // The types of the bands getImage$ returns, where a calculation casts every one to a data type.
        getBandTypes() {
            const bands = outputImages.flatMap(({imageId, outputBands}) => {
                const dataType = calculations.find(calculation => calculation.imageId === imageId)?.dataType
                return outputBands.map(band => ({name: outputBandName(band), type: DATA_TYPES[dataType]}))
            }).filter(({name}) => !selectedBands?.length || selectedBands.includes(name))
            return bands.every(({type}) => type) ? bands.map(({type}) => type) : undefined
        },
        getGeometry$
    }
}

// The range of each data type a calculation can be cast to. A band of an input image, or of a calculation cast to
// 'auto', is typed by Earth Engine. 64-bit integers are left out: no marker outside their range is exact in a double.
const integer = (min, max) => ({precision: 'int', min, max})
const DATA_TYPES = {
    int8: integer(-128, 127),
    uint8: integer(0, 255),
    byte: integer(0, 255),
    int16: integer(-32768, 32767),
    short: integer(-32768, 32767),
    uint16: integer(0, 65535),
    int32: integer(-2147483648, 2147483647),
    int: integer(-2147483648, 2147483647),
    uint32: integer(0, 4294967295),
    float: {precision: 'float'},
    double: {precision: 'double'}
}

export default bandMath
