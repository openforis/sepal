import PropTypes from 'prop-types'
import React from 'react'

import {msg} from '~/translate'
import {Layout} from '~/widget/layout'
import {Message} from '~/widget/message'

import styles from './gediCalibrationDiagnostics.module.css'

// What calibrating a draft found (lib/js/ee/src/regression/gediCalibration.js calibrationDiagnostics), flagging what
// Bullock et al. screen candidate models for: predictors correlated above 0.9, and coefficients not significant at
// 0.05, judged by |t| below 2.
export const GediCalibrationDiagnostics = ({diagnostics, predictors, current, sufficient}) => {
    const {pairs, coefficients} = diagnostics
    return (
        <Layout type='vertical' spacing='tight' className={current ? null : styles.stale}>
            {current ? null : <Message type='info' text={msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.stale')}/>}
            {sufficient
                ? null
                : <Message type='warning' text={msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.tooFewPairs', {pairs})}/>}
            {coefficients ? renderFit(diagnostics, predictors) : renderPairs(pairs)}
        </Layout>
    )
}

const renderPairs = pairs => (
    <div className={styles.summary}>
        {msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.pairs', {pairs})}
    </div>
)

const renderFit = (diagnostics, predictors) => {
    const {pairs, coefficients, standardErrors, tValues, correctionFactor, r2, rmse, cvRmse, correlations = []} = diagnostics
    const collinear = correlations.filter(({correlation}) => Math.abs(correlation) > COLLINEAR)
    const terms = [
        msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.constant'),
        ...predictors.map(predictorLabel)
    ]
    return (
        <React.Fragment>
            <div className={styles.summary}>
                {msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.summary', {
                    pairs,
                    r2: format(r2, 2),
                    rmse: format(rmse, 1),
                    cvRmse: format(cvRmse, 1),
                    correctionFactor: format(correctionFactor, 3)
                })}
            </div>
            <table className={styles.coefficients}>
                <thead>
                    <tr>
                        <th/>
                        <th>{msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.coefficient')}</th>
                        <th>{msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.standardError')}</th>
                        <th>t</th>
                    </tr>
                </thead>
                <tbody>
                    {terms.map((term, i) => (
                        <tr key={term} className={i > 0 && Math.abs(tValues[i]) < SIGNIFICANT_T ? styles.insignificant : null}>
                            <td>{term}</td>
                            <td>{format(coefficients[i], 4)}</td>
                            <td>{format(standardErrors[i], 4)}</td>
                            <td>{format(tValues[i], 2)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {terms.slice(1).some((_term, i) => Math.abs(tValues[i + 1]) < SIGNIFICANT_T)
                ? <Message type='warning' text={msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.insignificant')}/>
                : null}
            {collinear.map(({predictors: [first, second], correlation}) => (
                <Message
                    key={`${first}-${second}`}
                    type='warning'
                    text={msg('process.regression.panel.trainingData.form.gediCalibration.diagnostics.collinear', {
                        first, second, correlation: format(correlation, 2)
                    })}/>
            ))}
        </React.Fragment>
    )
}

const COLLINEAR = 0.9
const SIGNIFICANT_T = 2

const predictorLabel = ({band, transform}) => {
    const offset = band.startsWith('rh') ? ' + 100' : ''
    switch (transform) {
        case 'SQRT':
            return `√(${band}${offset})`
        case 'LOG':
            return `ln(${band}${offset})`
        default:
            return offset ? `${band}${offset}` : band
    }
}

const format = (value, digits) =>
    Number.isFinite(value) ? value.toFixed(digits) : '-'

GediCalibrationDiagnostics.propTypes = {
    current: PropTypes.bool.isRequired,
    diagnostics: PropTypes.object.isRequired,
    predictors: PropTypes.array.isRequired,
    sufficient: PropTypes.bool.isRequired
}
