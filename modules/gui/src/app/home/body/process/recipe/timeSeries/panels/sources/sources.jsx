import _ from 'lodash'
import React from 'react'

import {RADAR_SENSORS} from '#sepal/recipe/radar/sensors'
import {dataSetPeriod} from '#sepal/recipe/type/timeSeries'
import {CloudCoverSlider} from '~/app/home/body/process/recipe/collections/cloudCoverSlider'
import {draftSelection, withSelectedClassification} from '~/app/home/body/process/recipe/collections/selectedClassification'
import {isOpticalDataSet} from '~/app/home/body/process/recipe/opticalMosaic/sources'
import {RecipeInput} from '~/app/home/body/process/recipe/sources/recipeInput'
import {RecipeFormPanel, recipeFormPanel} from '~/app/home/body/process/recipeFormPanel'
import {compose} from '~/compose'
import {dataSetOptions, defaultDataSet, toSources} from '~/sources'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {Form} from '~/widget/form'
import {Layout} from '~/widget/layout'
import {Panel} from '~/widget/panel/panel'

import styles from './sources.module.css'

const fields = {
    advanced: new Form.Field(),
    dataSetType: new Form.Field()
        .notEmpty(),
    dataSets: new Form.Field()
        .notEmpty(),
    cloudPercentageThreshold: new Form.Field(),
    asset: new Form.Field()
        .skip((v, {dataSets}) => !['BASEMAPS', 'DAILY'].includes(dataSets))
        .notBlank(),
    validAsset: new Form.Field()
        .skip((v, {dataSets}) => !['BASEMAPS', 'DAILY'].includes(dataSets))
        .notBlank(),
    classification: new Form.Field()
}

const mapRecipeToProps = recipe => ({
    dates: selectFrom(recipe, 'model.dates'),
    corrections: selectFrom(recipe, 'model.options.corrections')
})

class _Sources extends React.Component {
    // More is where the classification is chosen, so Sources open on it while one is selected, as on More pressed before.
    constructor(props) {
        super(props)
        const {inputs: {advanced, classification}} = props
        this.state = {advanced: Boolean(advanced.value) || Boolean(classification.value)}
    }

    render() {
        const {advanced} = this.state
        const {inputs: {dataSetType, cloudPercentageThreshold}} = this.props
        return (
            <RecipeFormPanel
                className={styles.panel}
                placement='bottom-right'>
                <Panel.Header
                    icon='cog'
                    title={msg('process.timeSeries.panel.sources.title')}/>
                <Panel.Content>
                    <Layout>
                        {this.renderDataSetTypes()}
                        {this.renderDataSets()}
                        {dataSetType.value === 'OPTICAL' ? <CloudCoverSlider input={cloudPercentageThreshold}/> : null}
                        {this.renderAssetId()}
                        {advanced || this.classificationProblem() ? this.renderClassification() : null}
                    </Layout>
                </Panel.Content>
                <Form.PanelButtons>
                    <Button
                        label={advanced ? msg('button.less') : msg('button.more')}
                        onClick={() => this.setAdvanced(!advanced)}/>
                </Form.PanelButtons>
            </RecipeFormPanel>
        )
    }

    // The classification is chosen under More; while what is selected there cannot be used, it shows anyway, saying why.
    classificationProblem() {
        const {form, inputs: {classification}} = this.props
        return !!form.getErrorMessage(classification)
    }

    renderDataSetTypes() {
        const {inputs: {dataSetType}} = this.props
        const options = [
            {value: 'OPTICAL', label: msg('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')},
            {value: 'RADAR', label: msg('process.ccdc.panel.sources.form.dataSetTypes.RADAR')},
            {value: 'PLANET', label: msg('process.ccdc.panel.sources.form.dataSetTypes.PLANET')},
        ]
        return (
            <Form.Buttons
                label={msg('process.ccdc.panel.sources.form.dataSetType.label')}
                input={dataSetType}
                options={options}
            />
        )
    }

    renderDataSets() {
        const {form, inputs: {dataSetType, dataSets}} = this.props
        if (!dataSetType.value) {
            return null
        }
        return (
            <Form.Buttons
                label={msg('process.ccdc.panel.sources.form.dataSets.label')}
                input={dataSets}
                options={this.dataSetOptions()}
                multiple={dataSetType.value === 'OPTICAL'}
                errorMessage={form.getErrorMessage(dataSets)}
            />
        )
    }

    renderClassification() {
        const {inputs: {classification}} = this.props
        return (
            <RecipeInput
                label={msg('process.timeSeries.panel.sources.form.classification.label')}
                tooltip={msg('process.timeSeries.panel.sources.form.classification.tooltip')}
                placeholder={msg('process.timeSeries.panel.sources.form.classification.placeholder')}
                input={classification}
                filter={type => type.id === 'CLASSIFICATION'}
                allowClear
                busyMessage={this.props.selectedClassification.loading && msg('widget.loading')}
            />
        )
    }

    renderAssetId() {
        const {inputs: {dataSets, asset, validAsset}} = this.props
        if (!['BASEMAPS', 'DAILY'].includes(dataSets.value)) {
            return null
        }
        return (
            <Form.AssetCombo
                input={asset}
                label={msg('process.planetMosaic.panel.sources.form.asset.label')}
                placeholder={msg('process.planetMosaic.panel.sources.form.asset.placeholder')}
                allowedTypes={['ImageCollection']}
                autoFocus
                onLoading={() => validAsset.set('')}
                onLoaded={() => validAsset.set('valid')}
            />
        )
    }

    componentDidMount() {
        const {inputs: {dataSetType}} = this.props
        if (!dataSetType.value) {
            dataSetType.set('OPTICAL')
        }
    }

    componentDidUpdate(prevProps) {
        const {inputs: {dataSetType: {value: prevDataSetType}}} = prevProps
        const {inputs: {dataSetType: {value: dataSetType}, dataSets, asset}} = this.props
        const dataSetTypeChanged = prevDataSetType !== dataSetType
        if (dataSetTypeChanged) {
            const options = this.dataSetOptions()
            const validDataSets = _.intersection(options.map(({value}) => value), dataSets.value)
            if (!validDataSets.length) {
                const first = defaultDataSet(dataSetType, this.period(), RADAR_SENSORS)
                dataSets.set(dataSetType === 'OPTICAL' ? [first].filter(Boolean) : first ?? null)
            }
            if (dataSetType !== 'PLANET') {
                asset.set(null)
            }
        }
    }

    dataSetOptions() {
        const {inputs: {dataSetType, dataSets}} = this.props
        return dataSetOptions({type: dataSetType.value, period: this.period(), chosen: dataSets.value, radarSensors: RADAR_SENSORS})
    }

    period() {
        const {dates, corrections} = this.props
        return dataSetPeriod({dates, options: {corrections}})
    }

    setAdvanced(enabled) {
        const {inputs: {advanced}} = this.props
        this.setState({advanced: enabled})
        advanced.set(enabled)
    }
}

const valuesToModel = ({dataSetType, asset, dataSets, cloudPercentageThreshold, classification}) => {
    return ({
        dataSetType,
        dataSets: toSources(_.isArray(dataSets) ? dataSets : [dataSets]),
        cloudPercentageThreshold,
        assets: asset ? [asset] : [],
        classification
    })
}

const modelToValues = ({dataSetType, assets, dataSets, cloudPercentageThreshold = 100, classification}) => {
    const dataSetIds = _.uniq(Object.values(dataSets || {}).flat())
    const defaultedDataSetType = dataSetType
        ? dataSetType
        : dataSetIds.find(dataSetId => isOpticalDataSet(dataSetId))
            ? 'OPTICAL'
            : dataSetIds.some(dataSetId => RADAR_SENSORS.includes(dataSetId))
                ? 'RADAR'
                : 'PLANET'
    return ({
        dataSetType: defaultedDataSetType,
        dataSets: defaultedDataSetType === 'OPTICAL' || !dataSetIds.length ? dataSetIds : dataSetIds[0],
        cloudPercentageThreshold,
        asset: _.isEmpty(assets) ? null : assets[0],
        validAsset: true,
        classification
    })
}

// Sources hold the Classification their draft selects, saying while it is read.
export const Sources = compose(
    _Sources,
    withSelectedClassification({candidate: draftSelection, loadError: 'process.timeSeries.panel.sources.classificationLoadError'}),
    recipeFormPanel({id: 'sources', fields, mapRecipeToProps, modelToValues, valuesToModel})
)

Sources.propTypes = {}
