import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'

import {dataSetPeriod} from '#sepal/recipe/type/opticalMosaic'
import {CloudCoverSlider} from '~/app/home/body/process/recipe/collections/cloudCoverSlider'
import {RecipeActions} from '~/app/home/body/process/recipe/opticalMosaic/opticalMosaicRecipe'
import {RecipeFormPanel, recipeFormPanel} from '~/app/home/body/process/recipeFormPanel'
import {compose} from '~/compose'
import {dataSetOptions, toSources} from '~/sources'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {Form} from '~/widget/form'
import {Layout} from '~/widget/layout'
import {Panel} from '~/widget/panel/panel'

import styles from './sources.module.css'

const fields = {
    dataSets: new Form.Field()
        .notEmpty(),
    cloudPercentageThreshold: new Form.Field()
}

const mapRecipeToProps = recipe => ({
    dates: selectFrom(recipe, 'model.dates'),
    corrections: selectFrom(recipe, 'model.compositeOptions.corrections')
})

class _Sources extends React.Component {
    constructor(props) {
        super(props)
        const {recipeId} = props
        this.recipeActions = RecipeActions(recipeId)
    }

    render() {
        const {inputs: {cloudPercentageThreshold}} = this.props
        return (
            <RecipeFormPanel
                className={styles.panel}
                placement='bottom-right'
                onApply={(_values, model) => {
                    if (Object.keys(model.dataSets).length > 1) {
                        this.recipeActions.enableBandCalibration().dispatch()
                        this.recipeActions.useAllScenes().dispatch()
                    }
                }}>
                <Panel.Header
                    icon='satellite-dish'
                    title={msg('process.mosaic.panel.sources.title')}/>
                <Panel.Content>
                    <Layout>
                        {this.renderDataSets()}
                        <CloudCoverSlider input={cloudPercentageThreshold}/>
                    </Layout>
                </Panel.Content>
                <Form.PanelButtons/>
            </RecipeFormPanel>
        )
    }

    renderDataSets() {
        const {dates, corrections, form, inputs: {dataSets}} = this.props
        return (
            <Form.Buttons
                label={msg('process.changeAlerts.panel.sources.form.dataSets.label')}
                input={dataSets}
                options={dataSetOptions({type: 'OPTICAL', period: dataSetPeriod({dates, compositeOptions: {corrections}}), chosen: dataSets.value})}
                multiple
                errorMessage={form.getErrorMessage(dataSets)}
            />
        )
    }
}

const valuesToModel = ({dataSets, cloudPercentageThreshold}) => {
    return ({
        dataSets: toSources(_.isArray(dataSets) ? dataSets : [dataSets]),
        cloudPercentageThreshold
    })
}

const modelToValues = ({dataSets, cloudPercentageThreshold}) => {
    const dataSetIds = _.uniq(Object.values(dataSets || {}).flat())
    return ({
        dataSets: dataSetIds,
        cloudPercentageThreshold
    })
}

const additionalPolicy = () => ({sceneSelection: 'allow'})

export const Sources = compose(
    _Sources,
    recipeFormPanel({id: 'sources', fields, mapRecipeToProps, modelToValues, valuesToModel, additionalPolicy})
)

Sources.propTypes = {
    recipeId: PropTypes.string
}
