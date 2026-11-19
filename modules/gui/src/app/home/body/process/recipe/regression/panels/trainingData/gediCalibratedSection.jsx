import _ from 'lodash'
import moment from 'moment'
import PropTypes from 'prop-types'
import React from 'react'
import {Subject, takeUntil} from 'rxjs'

import {GEDI_FIRST_DATE, GEDI_PREDICTORS, isCalibrationConfigured, L2A, L2B, L4A, TRANSFORMS} from '#sepal/recipe/regression/gediCalibration'
import api from '~/apiRegistry'
import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {Buttons} from '~/widget/buttons'
import {Combo} from '~/widget/combo'
import {Form} from '~/widget/form'
import {FormCombo} from '~/widget/form/combo'
import {Layout} from '~/widget/layout'
import {Message} from '~/widget/message'
import {NumberButtons} from '~/widget/numberButtons'

import styles from './gediCalibratedSection.module.css'
import {GediCalibrationDiagnostics} from './gediCalibrationDiagnostics'
import {
    calibrated,
    footprintsDraftOf,
    gediCalibrationDraft,
    gediCalibrationValues,
    isCurrent,
    isCurrentFootprints,
    isSufficient,
    valuedFootprints
} from './gediCalibrationForm'

// The editor of a GEDI_CALIBRATED data set: the field plots it calibrates with, the model it fits, and in Advanced, which
// shots it reads and how plots pair with them. Calibrating runs the draft in Earth Engine and shows what it found; a
// draft calibrates by itself once it names a plot table, value column and predictor. Once enough plots pair, the
// footprints within the Regression's first input image are valued, to be stored as the data set's points: training
// on them then reads neither GEDI nor the plots.
export class GediCalibratedSection extends React.Component {
    calibrate$ = new Subject()
    footprints$ = new Subject()
    state = {columns: [], advanced: false}

    render() {
        const {advanced} = this.state
        return (
            <Layout>
                {this.renderPlotsTable()}
                <div className={styles.twoColumns}>
                    {this.renderValueColumn()}
                    {this.renderDateColumn()}
                </div>
                {this.renderResponse()}
                {this.renderPredictors()}
                {advanced ? this.renderAdvanced() : null}
                <Layout type='horizontal' alignment='spaced'>
                    <Button
                        label={advanced ? msg('button.less') : msg('button.more')}
                        onClick={() => this.setState(({advanced}) => ({advanced: !advanced}))}/>
                    <Button
                        look='apply'
                        icon='play'
                        label={msg('process.regression.panel.trainingData.form.gediCalibration.calibrate.label')}
                        tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.calibrate.tooltip')}
                        busy={this.props.stream('GEDI_CALIBRATION').active}
                        disabled={!isCalibrationConfigured(gediCalibrationDraft(this.values()))}
                        onClick={() => this.calibrate()}/>
                </Layout>
                {this.renderStatus()}
                {this.renderDiagnostics()}
                {this.renderFootprints()}
            </Layout>
        )
    }

    renderPlotsTable() {
        const {inputs: {plotsTable}} = this.props
        return (
            <Form.AssetCombo
                label={msg('process.regression.panel.trainingData.form.gediCalibration.plotsTable.label')}
                tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.plotsTable.tooltip')}
                placeholder={msg('process.regression.panel.trainingData.form.gediCalibration.plotsTable.placeholder')}
                autoFocus
                input={plotsTable}
                allowedTypes={['Table']}
                onLoading={() => this.setState({columns: []})}
                onChange={table => this.selectTable(table)}
                busyMessage={this.props.stream('LOAD_GEDI_PLOT_COLUMNS').active && msg('widget.loading')}
            />
        )
    }

    renderValueColumn() {
        const {inputs: {plotsValueColumn}} = this.props
        const {columns} = this.state
        return (
            <FormCombo
                label={msg('process.regression.panel.trainingData.form.gediCalibration.plotsValueColumn.label')}
                tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.plotsValueColumn.tooltip')}
                placeholder={msg('process.regression.panel.trainingData.form.gediCalibration.plotsValueColumn.placeholder')}
                input={plotsValueColumn}
                disabled={!columns.length}
                options={columns.map(column => ({value: column, label: column}))}
            />
        )
    }

    renderDateColumn() {
        const {inputs: {plotsDateColumn}} = this.props
        const {columns} = this.state
        return (
            <FormCombo
                label={msg('process.regression.panel.trainingData.form.gediCalibration.plotsDateColumn.label')}
                tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.plotsDateColumn.tooltip')}
                placeholder={msg('process.regression.panel.trainingData.form.gediCalibration.plotsDateColumn.placeholder')}
                input={plotsDateColumn}
                disabled={!columns.length}
                allowClear
                options={columns.map(column => ({value: column, label: column}))}
            />
        )
    }

    renderResponse() {
        const {inputs: {response}} = this.props
        return (
            <Form.Buttons
                label={msg('process.regression.panel.trainingData.form.gediCalibration.response.label')}
                tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.response.tooltip')}
                input={response}
                options={TRANSFORMS.map(transform => ({value: transform, label: transformLabel(transform)}))}
            />
        )
    }

    renderPredictors() {
        const {inputs: {predictors}} = this.props
        const rows = predictors.value || []
        return (
            <Layout type='vertical' spacing='tight'>
                <div className={styles.label}>
                    {msg('process.regression.panel.trainingData.form.gediCalibration.predictors.label')}
                </div>
                {rows.map((predictor, index) => this.renderPredictor(predictor, index, rows))}
                <Button
                    look='add'
                    icon='plus'
                    label={msg('process.regression.panel.trainingData.form.gediCalibration.predictors.add')}
                    disabled={rows.length >= MAX_PREDICTORS}
                    onClick={() => predictors.set([...rows, {band: unusedBand(rows), transform: 'NONE'}])}/>
            </Layout>
        )
    }

    renderPredictor({band, transform}, index, rows) {
        const {inputs: {predictors}} = this.props
        const update = change => predictors.set(rows.map((row, i) => i === index ? {...row, ...change} : row))
        return (
            <Layout key={index} type='horizontal-nowrap' spacing='compact'>
                <Combo
                    className={styles.band}
                    value={band}
                    options={predictorOptions(rows, band)}
                    onChange={({value}) => update({band: value})}/>
                <Buttons
                    selected={transform}
                    options={TRANSFORMS.map(value => ({value, label: transformLabel(value)}))}
                    onChange={value => update({transform: value})}/>
                <Button
                    chromeless
                    shape='circle'
                    icon='trash'
                    tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.predictors.remove')}
                    onClick={() => predictors.set(rows.filter((_row, i) => i !== index))}/>
            </Layout>
        )
    }

    renderAdvanced() {
        const {inputs: {fromDate, toDate, minSensitivity, leafOnOnly, maxDistance, maxElevationDifference, undisturbed, forestMask}} = this.props
        const today = moment().format('YYYY-MM-DD')
        return (
            <Layout>
                <div className={styles.twoColumns}>
                    <Form.DatePicker
                        label={msg('process.regression.panel.trainingData.form.gediCalibration.fromDate.label')}
                        tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.fromDate.tooltip')}
                        input={fromDate}
                        startDate={GEDI_FIRST_DATE}
                        endDate={today}/>
                    <Form.DatePicker
                        label={msg('process.regression.panel.trainingData.form.gediCalibration.toDate.label')}
                        tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.toDate.tooltip')}
                        input={toDate}
                        startDate={GEDI_FIRST_DATE}
                        endDate={today}/>
                    {this.renderNumber('minSensitivity', minSensitivity)}
                    {this.renderBoolean('leafOnOnly', leafOnOnly)}
                    {this.renderNumber('maxDistance', maxDistance)}
                    {this.renderNumber('maxElevationDifference', maxElevationDifference)}
                    {this.renderBoolean('undisturbed', undisturbed)}
                    {this.renderFootprintCount()}
                </div>
                <Form.AssetCombo
                    label={msg('process.regression.panel.trainingData.form.gediCalibration.forestMask.label')}
                    tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.forestMask.tooltip')}
                    placeholder={msg('process.regression.panel.trainingData.form.gediCalibration.forestMask.placeholder')}
                    input={forestMask}
                    allowedTypes={['Image']}
                />
            </Layout>
        )
    }

    renderNumber(name, input) {
        return (
            <Form.Input
                label={msg(`process.regression.panel.trainingData.form.gediCalibration.${name}.label`)}
                tooltip={msg(`process.regression.panel.trainingData.form.gediCalibration.${name}.tooltip`)}
                input={input}
                type='number'
            />
        )
    }

    renderBoolean(name, input) {
        return (
            <Form.Buttons
                label={msg(`process.regression.panel.trainingData.form.gediCalibration.${name}.label`)}
                tooltip={msg(`process.regression.panel.trainingData.form.gediCalibration.${name}.tooltip`)}
                input={input}
                options={[
                    {value: true, label: msg('button.enabled')},
                    {value: false, label: msg('button.disabled')}
                ]}
            />
        )
    }

    renderFootprintCount() {
        const {inputs: {footprintCount}} = this.props
        return (
            <NumberButtons
                label={msg('process.regression.panel.trainingData.form.gediCalibration.footprintCount.label')}
                tooltip={msg('process.regression.panel.trainingData.form.gediCalibration.footprintCount.tooltip')}
                input={footprintCount}
                options={[
                    {value: 1000, label: '1K'},
                    {value: 2000, label: '2K'},
                    {value: 5000, label: '5K'},
                    {value: 10000, label: '10K'},
                    {value: 20000, label: '20K'}
                ]}
            />
        )
    }

    renderStatus() {
        const {stream, inputs: {calibration}} = this.props
        const {failure} = this.state
        if (stream('GEDI_CALIBRATION').active) {
            return null
        } else if (failure) {
            return <Message type='error' text={failure}/>
        } else if (!calibration.value) {
            return <Message type='info' text={msg('process.regression.panel.trainingData.form.gediCalibration.calibration.required')}/>
        } else {
            return null
        }
    }

    renderFootprints() {
        const {stream, inputImage, inputs: {calibration, footprints}} = this.props
        const {footprintsFailure} = this.state
        const values = this.values()
        const message = key => msg(`process.regression.panel.trainingData.form.gediCalibration.footprints.${key}`, {
            count: footprints.value?.referenceData?.length ?? values.footprintCount
        })
        if (!isCurrent(calibration.value, values) || !isSufficient(calibration.value, values)) {
            return null
        } else if (!inputImage) {
            return <Message type='warning' text={message('noInputImage')}/>
        } else if (stream('GEDI_FOOTPRINTS').active) {
            return <Message type='info' text={message('busy')}/>
        } else if (footprintsFailure) {
            return <Message type='error' text={footprintsFailure}/>
        } else if (!isCurrentFootprints(footprints.value, values)) {
            return null
        } else if (footprints.value.referenceData.length) {
            return <Message type='normal' text={message('count')}/>
        } else {
            return <Message type='warning' text={message('none')}/>
        }
    }

    renderDiagnostics() {
        const {inputs: {calibration}} = this.props
        const values = this.values()
        return calibration.value
            ? (
                <GediCalibrationDiagnostics
                    diagnostics={calibration.value.diagnostics}
                    predictors={values.predictors || []}
                    current={isCurrent(calibration.value, values)}
                    sufficient={isSufficient(calibration.value, values)}/>
            )
            : null
    }

    componentDidMount() {
        const {inputs: {plotsTable}} = this.props
        this.setDefaults()
        if (plotsTable.value) {
            this.loadColumns(plotsTable.value)
        }
        this.calibrateOnceConfigured()
    }

    componentDidUpdate() {
        this.calibrateOnceConfigured()
        this.valueFootprintsOnceCalibrated()
    }

    componentWillUnmount() {
        this.calibrate$.next()
        this.calibrate$.complete()
        this.footprints$.next()
        this.footprints$.complete()
    }

    selectTable(table) {
        const {inputs: {name, plotsValueColumn, plotsDateColumn}} = this.props
        name.set(table ? table.substring(table.lastIndexOf('/') + 1) : null)
        plotsValueColumn.set(null)
        plotsDateColumn.set(null)
        this.loadColumns(table)
    }

    loadColumns(table) {
        const {stream, inputs: {plotsTable}} = this.props
        this.setState({columns: []})
        plotsTable.setInvalid()
        if (!table) {
            return
        }
        stream('LOAD_GEDI_PLOT_COLUMNS',
            api.gee.loadEETableColumns$(table),
            columns => this.setState({columns}),
            error => plotsTable.setInvalid(errorMessage(error))
        )
    }

    // A new data set has no model to take values from, so it starts from Bullock's settings. A saved one always holds
    // predictors.
    setDefaults() {
        const {inputs} = this.props
        if (!_.isEmpty(inputs.predictors.value)) {
            return
        }
        Object.entries(gediCalibrationValues({}))
            .filter(([_name, value]) => value !== undefined && value !== null)
            .forEach(([name, value]) => inputs[name].set(value))
    }

    // Calibrates when the draft first holds everything a calibration needs; later edits wait for Calibrate, as each
    // calibration takes Earth Engine some seconds to minutes.
    calibrateOnceConfigured() {
        const configured = isCalibrationConfigured(gediCalibrationDraft(this.values()))
        if (configured && !this.configured) {
            this.calibrate()
        }
        this.configured = configured
    }

    // The result is kept with the draft it ran for, so a draft edited meanwhile takes none of it.
    calibrate() {
        const {stream, inputs: {calibration}} = this.props
        const values = this.values()
        this.calibrate$.next()
        this.footprints$.next()
        this.footprintsDraft = null
        this.setState({failure: null, footprintsFailure: null})
        calibration.setInvalid()
        stream('GEDI_CALIBRATION',
            api.gee.gediCalibration$(gediCalibrationDraft(values)).pipe(takeUntil(this.calibrate$)),
            diagnostics => calibration.set(calibrated(values, diagnostics)),
            error => {
                const failure = errorMessage(error)
                this.setState({failure})
                calibration.setInvalid(failure)
            }
        )
    }

    // Values the footprints of a draft calibrated with enough pairs, once for each draft: a failure is retried by
    // calibrating again.
    valueFootprintsOnceCalibrated() {
        const {inputImage, inputs: {calibration, footprints}} = this.props
        const values = this.values()
        const draft = footprintsDraftOf(values)
        if (inputImage
            && isCurrent(calibration.value, values)
            && isSufficient(calibration.value, values)
            && !isCurrentFootprints(footprints.value, values)
            && this.footprintsDraft !== draft) {
            this.footprintsDraft = draft
            this.valueFootprints(values)
        }
    }

    valueFootprints(values) {
        const {stream, inputImage, inputs: {footprints}} = this.props
        this.footprints$.next()
        this.setState({footprintsFailure: null})
        stream('GEDI_FOOTPRINTS',
            api.gee.gediFootprints$(gediCalibrationDraft(values), inputImage).pipe(takeUntil(this.footprints$)),
            referenceData => footprints.set(valuedFootprints(values, referenceData)),
            error => this.setState({footprintsFailure: errorMessage(error, 'footprints.failed')})
        )
    }

    values() {
        const {inputs} = this.props
        return Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value]))
    }
}

const MAX_PREDICTORS = 6

const PRODUCT_LABELS = {[L2A]: 'GEDI L2A', [L2B]: 'GEDI L2B', [L4A]: 'GEDI L4A'}

// The metrics not already predicted from, but `band`, grouped by product.
const predictorOptions = (rows, band) => [L2A, L2B, L4A].map(product => ({
    label: PRODUCT_LABELS[product],
    options: GEDI_PREDICTORS
        .filter(predictor => predictor.product === product)
        .filter(predictor => predictor.band === band || !rows.some(row => row.band === predictor.band))
        .map(predictor => ({value: predictor.band, label: predictor.band}))
}))

const unusedBand = rows =>
    ['rh98', 'rh50', 'rh75', 'rh25', 'cover', 'pai'].find(band => !rows.some(row => row.band === band))

const transformLabel = transform =>
    msg(`process.regression.panel.trainingData.form.gediCalibration.transform.${transform}`)

const errorMessage = (error, failed = 'calibrate.failed') => {
    const {defaultMessage, messageKey, messageArgs} = error.response || {}
    return messageKey
        ? msg(messageKey, messageArgs, defaultMessage)
        : msg(`process.regression.panel.trainingData.form.gediCalibration.${failed}`)
}

GediCalibratedSection.propTypes = {
    inputs: PropTypes.object.isRequired,
    inputImage: PropTypes.object,
    stream: PropTypes.func.isRequired
}
