import _ from 'lodash'
import React from 'react'

import {collectionIndexes} from '#sepal/recipe/collectionBands'
import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {dataSetPeriod, radarLandTrendrMeasures} from '#sepal/recipe/type/landTrendr'
import {CollectionSourceForm} from '~/app/home/body/process/recipe/collections/collectionSourceForm'
import {RecipeFormPanel, recipeFormPanel} from '~/app/home/body/process/recipeFormPanel'
import {compose} from '~/compose'
import {dataSetOptions, dataSetTypeOf, toDataSetIds, toSources, withChosenBands} from '~/sources'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {Form} from '~/widget/form'
import {Layout} from '~/widget/layout'
import {Panel} from '~/widget/panel/panel'

import {defaultModel, radarPreprocessingDefaults} from '../../landTrendrRecipe'
import {indexLabel} from '../../sourcesRequirements'
import styles from './sources.module.css'

const BAND_DEFAULTS = {
    OPTICAL: defaultModel.sources.index,
    RADAR: {SENTINEL_1: 'VV', ALOS_2: 'HH'}
}

const fields = {
    dataSetType: new Form.Field(),
    dataSets: new Form.Field()
        .notEmpty('process.landTrendr.panel.sources.form.dataSets.required'),
    cloudPercentageThreshold: new Form.Field(),
    index: new Form.Field()
        .notBlank('process.landTrendr.panel.sources.form.index.required')
}

const mapRecipeToProps = recipe => ({
    dates: selectFrom(recipe, 'model.dates'),
    options: recipe.model?.options,
    appliedDataSets: recipe.model?.sources?.dataSets
})

class _Sources extends React.Component {
    sourceForm = new CollectionSourceForm({
        panelWizard: this.props.panelWizard,
        defaults: BAND_DEFAULTS,
        bandField: 'index'
    })

    render() {
        const {inputs: {dataSetType}} = this.props
        return (
            <RecipeFormPanel
                className={styles.panel}
                additionalUpdates={values => this.additionalUpdates(values)}
                onApply={this.sourceForm.save}
                placement='bottom-right'>
                <Panel.Header
                    icon='cog'
                    title={msg('process.landTrendr.panel.sources.title')}/>
                <Panel.Content>
                    <Layout>
                        {this.renderDataSetTypes()}
                        {this.renderDataSets()}
                        {dataSetType.value === 'OPTICAL' ? this.renderCloudPercentageThreshold() : null}
                        {this.renderIndex()}
                    </Layout>
                </Panel.Content>
                <Form.PanelButtons/>
            </RecipeFormPanel>
        )
    }

    renderDataSetTypes() {
        const {inputs: {dataSetType}} = this.props
        return (
            <Form.Buttons
                label={msg('process.ccdc.panel.sources.form.dataSetType.label')}
                input={dataSetType}
                multiple={false}
                options={Object.keys(BAND_DEFAULTS).map(value => ({
                    value, label: msg(`process.ccdc.panel.sources.form.dataSetTypes.${value}`)
                }))}
                onChange={type => this.switchSource(type)}/>
        )
    }

    // What is wrong with the data sets chosen, if anything, is said here.
    renderDataSets() {
        const {form, inputs: {dataSetType: {value: type}, dataSets}} = this.props
        const options = dataSetOptions({type, period: this.period(), chosen: dataSets.value, radarSensors: Object.keys(BAND_DEFAULTS.RADAR)})
        return (
            <Form.Buttons
                label={msg('process.landTrendr.panel.sources.form.dataSets.label')}
                input={dataSets}
                options={options}
                multiple={type === 'OPTICAL'}
                errorMessage={form.getErrorMessage(dataSets)}
                onChange={type === 'RADAR' ? sensor => this.switchSource(sensor) : undefined}
            />
        )
    }

    renderCloudPercentageThreshold() {
        const {inputs: {cloudPercentageThreshold}} = this.props
        return (
            <Form.Slider
                label={msg('process.landTrendr.panel.sources.form.cloudPercentageThreshold.label')}
                tooltip={msg('process.landTrendr.panel.sources.form.cloudPercentageThreshold.tooltip')}
                input={cloudPercentageThreshold}
                minValue={0}
                maxValue={100}
                ticks={[0, 10, 25, 50, 75, 90, 100]}
                range='low'
                info={value =>
                    msg('process.landTrendr.panel.sources.form.cloudPercentageThreshold.value', {value})
                }
            />
        )
    }

    // The indexes the collection the draft's data sets configure, processed as PRC applies, can compute. The index chosen
    // stays shown as chosen, so the form has none to drop, whether or not it is among them; a blank one is none.
    renderIndex() {
        const {form, inputs: {dataSetType, index}} = this.props
        const labelKey = dataSetType.value === 'RADAR' ? 'radarMeasure' : 'index'
        const options = withChosenBands([this.indexOptions()], index.value || null, indexLabel).flat()
        return (
            <Form.Buttons
                label={msg(`process.landTrendr.panel.sources.form.${labelKey}.label`)}
                tooltip={msg(`process.landTrendr.panel.sources.form.${labelKey}.tooltip`)}
                input={index}
                options={options}
                multiple={false}
                disabled={!options.length}
                errorMessage={form.getErrorMessage(index)}
            />
        )
    }

    indexOptions() {
        const {options, inputs: {dataSets}} = this.props
        const selected = toSources(chosenDataSets(dataSets.value))
        const sensor = radarCollectionSensor(selected)
        const measures = sensor ? radarLandTrendrMeasures(sensor) : collectionIndexes({sources: {dataSets: selected}, options})
        return measures.map(value => ({value, label: indexLabel(value)}))
    }

    period() {
        const {dates, options} = this.props
        return dataSetPeriod({dates, options})
    }

    switchSource(source) {
        const {inputs, options} = this.props
        this.sourceForm.select(inputs, source, this.period(), options)
    }

    additionalUpdates({dataSets}) {
        const {appliedDataSets, options} = this.props
        const hadRadar = radarCollectionSensor(appliedDataSets)
        const sensor = radarCollectionSensor(toSources(chosenDataSets(dataSets)))
        return sensor && !hadRadar
            ? [{path: 'model.options', value: {...radarPreprocessingDefaults, ...options}}]
            : []
    }
}

const chosenDataSets = dataSets => _.isArray(dataSets) ? dataSets : [dataSets].filter(Boolean)

const valuesToModel = ({dataSets, cloudPercentageThreshold, index}) => ({
    dataSets: toSources(chosenDataSets(dataSets)),
    cloudPercentageThreshold,
    index
})

const modelToValues = ({dataSets, cloudPercentageThreshold, index}) => {
    const dataSetIds = _.uniq(toDataSetIds(dataSets))
    const type = dataSetTypeOf(dataSetIds) === 'RADAR' ? 'RADAR' : 'OPTICAL'
    return {dataSetType: type, dataSets: type === 'RADAR' ? dataSetIds[0] : dataSetIds, cloudPercentageThreshold, index}
}

export const Sources = compose(
    _Sources,
    recipeFormPanel({id: 'sources', fields, mapRecipeToProps, modelToValues, valuesToModel})
)

Sources.propTypes = {}
