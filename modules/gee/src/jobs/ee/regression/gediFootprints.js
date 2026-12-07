import {map, switchMap} from 'rxjs'

import {ifCalibratable$} from '#gee/jobs/ee/regression/gediCalibration'
import {job} from '#gee/jobs/job'
import ee from '#sepal/ee/ee'
import ImageFactory from '#sepal/ee/imageFactory'
import {calibratedFootprints} from '#sepal/ee/regression/gediCalibration'
import {fileName} from '#sepal/path'

// The footprints a draft GEDI_CALIBRATED data set values within `image`, the Regression's first input image, as the
// points its editor stores: [{x, y, value}].
const worker$ = ({
    requestArgs: {dataSet, image}
}) => ifCalibratable$(dataSet, () =>
    ImageFactory(image).getGeometry$().pipe(
        switchMap(region => ee.getInfo$(
            calibratedFootprints(dataSet, region)
                .map(footprint => ee.Feature(null, {xy: footprint.geometry().coordinates(), value: footprint.get('value')}))
                .reduceColumns(ee.Reducer.toList(2), ['xy', 'value'])
                .get('list'),
            `value GEDI footprints calibrated with ${dataSet.plots.eeTable}`
        )),
        map(footprints => footprints.map(([[x, y], value]) => ({x, y, value})))
    )
)

export default job({
    jobName: 'GEDI footprints',
    jobPath: fileName(import.meta.url),
    worker$
})
