import ee from '#sepal/ee/ee'

const maaskPreventingHoles = snowMasking =>
    collection => {
        const maskBands = snowMasking === 'OFF'
            ? ['cloud', 'snow']
            : ['cloud']
        // Earth Engine evaluates the hole even when there is no image to map, and an empty collection reduces to
        // an image without bands, which cannot be reduced again. Its emptiness is diagnosed downstream.
        const hole = ee.Image(ee.Algorithms.If(
            collection.limit(1).size(),
            collection
                .select(maskBands)
                .reduce(ee.Reducer.min()) // Reduce collection
                .reduce(ee.Reducer.min()), // Reduce image bands
            ee.Image(0)
        ))
        return collection.map(
            image => image.updateMask(
                hole.or(
                    image.select(maskBands).not().reduce(ee.Reducer.min())
                )
            )
        )
    }

export default maaskPreventingHoles
