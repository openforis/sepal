import ee from '#sepal/ee/ee'
import {ALOS_2, radarRatioBand} from '#sepal/recipe/radar/sensors'
import {timeScanStatistics} from '#sepal/recipe/type/radarMosaic'

const toDateComposite = (collection, [co, cross]) => {
    const mosaic = collection.qualityMosaic('quality')
    const ratio = mosaic.select(co).subtract(mosaic.select(cross)).rename(radarRatioBand(co, cross))
    return mosaic.addBands(ratio)
}

const toTimeScan = (collection, polarisations, sensor) => {
    const [co, cross] = polarisations
    const linearCv = sensor === ALOS_2
    const linearStats = linearCv ? ['nat_mean', 'nat_stdDev'] : ['nat_mean']
    const stats = ['min', 'max', 'mean', 'stdDev', 'median', ...linearStats]
    const shortStats = ['min', 'max', 'mean', 'std', 'med', ...linearStats]
    let reduced = collection
        .select([...polarisations.map(band => `${band}.*`), 'orbit'])
        .map(function (image) {
            return image.addBands(
                ee.Image(10).pow(image.select(polarisations).divide(10)).rename(polarisations.map(band => `${band}_nat`))
            )
        })
        .reduce(
            ee.Reducer.minMax()
                .combine(ee.Reducer.mean(), '', true)
                .combine(ee.Reducer.stdDev(), '', true)
                .combine(ee.Reducer.median(), '', true)
                .combine(ee.Reducer.mode(), '', true)
        )
        .select(
            [...polarisations.flatMap(band => stats.map(stat => `${band}_${stat}`)), 'orbit_mode'],
            [...polarisations.flatMap(band => shortStats.map(stat => `${band}_${stat}`)), 'orbit']
        )

    const coMedian = `${co}_med`
    const crossMedian = `${cross}_med`
    reduced = reduced.addBands(
        reduced.select(coMedian).subtract(reduced.select(crossMedian)).rename(radarRatioBand(coMedian, crossMedian))
    )
    const coefficients = polarisations.map(band => {
        const mean = reduced.select(`${band}_nat_mean`)
        const deviation = reduced.select(`${band}_${linearCv ? 'nat_stdDev' : 'std'}`)
        const coefficient = deviation.divide(mean)
        return linearCv ? coefficient.updateMask(mean.gt(0)) : coefficient
    })
    const cvBands = coefficients.map((coefficient, index) =>
        (linearCv ? coefficient.updateMask(coefficient.gt(0)) : coefficient)
            .log10().multiply(10).rename(`${polarisations[index]}_cv`))
    const withCv = reduced.addBands(ee.Image.cat(...cvBands))
    const [coCv, crossCv] = coefficients
    const total = coCv.add(crossCv)
    const ndcv = linearCv
        ? coCv.subtract(crossCv).divide(total).updateMask(total.gt(0))
        : ee.Image().expression(`(i.${co}_cv - i.${cross}_cv) / (i.${co}_cv + i.${cross}_cv)`, {i: withCv})

    return withCv
        .addBands(ndcv.rename('NDCV'))
        // Selecting by the declared statistics keeps the declaration and the image the same thing: a name nothing above
        // produces fails here rather than reaching a consumer.
        .select(timeScanStatistics(polarisations))
        .float()
}

export {toDateComposite, toTimeScan}
