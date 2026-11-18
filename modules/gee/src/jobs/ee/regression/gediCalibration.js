import {throwError} from 'rxjs'

import {job} from '#gee/jobs/job'
import ee from '#sepal/ee/ee'
import {calibrationDiagnostics} from '#sepal/ee/regression/gediCalibration'
import {ClientException} from '#sepal/exception'
import {fileName} from '#sepal/path'
import {calibrationProblems, isCalibrationConfigured} from '#sepal/recipe/regression/gediCalibration'

// What calibrating a draft GEDI_CALIBRATED data set finds, for its editor: the pairs, and where they suffice, the fit.
const worker$ = ({
    requestArgs: {dataSet}
}) => isCalibrationConfigured(dataSet) && !calibrationProblems(dataSet).length
    ? ee.getInfo$(calibrationDiagnostics(dataSet), `calibrate GEDI with ${dataSet.plots.eeTable}`)
    : throwError(() => new ClientException('Invalid GEDI calibration', {
        userMessage: {
            message: 'The calibration settings are incomplete or invalid',
            key: 'process.regression.gediCalibration.invalid'
        }
    }))

export default job({
    jobName: 'GEDI calibration',
    jobPath: fileName(import.meta.url),
    worker$
})
