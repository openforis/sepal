import _ from 'lodash'
import React from 'react'

import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {landTrendrDefaultOrbits} from '#sepal/recipe/type/landTrendr'
import {setInitialized} from '~/app/home/body/process/recipe'
import {ChartPixelButton} from '~/app/home/body/process/recipe/charts/chartPixelButton'
import {Aoi} from '~/app/home/body/process/recipe/mosaic/panels/aoi/aoi'
import {Options as RadarOptions} from '~/app/home/body/process/recipe/mosaic/panels/radarMosaicOptions/options'
import {createCompositeOptions} from '~/app/home/body/process/recipe/opticalMosaic/panels/compositeOptions/compositeOptions'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {PanelWizard} from '~/widget/panelWizard'
import {Toolbar} from '~/widget/toolbar/toolbar'

import {SectionButton} from '../../requirements/sectionButton'
import {RetrieveButton} from '../../retrieve/retrieveButton'
import {RecipeActions} from '../landTrendrRecipe'
import {ChartPixel} from './chartPixel'
import {Dates} from './dates/dates'
import styles from './landTrendrToolbar.module.css'
import {Options} from './options/options'
import {Retrieve} from './retrieve/retrieve'
import {Sources} from './sources/sources'

const mapRecipeToProps = recipe => ({
    recipeId: recipe.id,
    initialized: selectFrom(recipe, 'ui.initialized'),
    sensor: radarCollectionSensor(recipe.model?.sources?.dataSets)
})

const applyPreprocessing = (values, saved) => ({...saved, ...values})

const applyRadarPreprocessing = (defaultOrbits, {orbits, ...values}, saved) => {
    // Missing passes inherit the sensor's default across source changes.
    const keepOrbits = saved?.orbits != null || _.xor(orbits, defaultOrbits).length > 0
    return {...saved, ...values, ...keepOrbits && {orbits}}
}

class _LandTrendrToolbar extends React.Component {
    constructor(props) {
        super(props)
        this.recipeActions = RecipeActions(props.recipeId)
    }

    render() {
        const {recipeId, initialized, sensor} = this.props
        const defaultOrbits = sensor ? landTrendrDefaultOrbits(sensor) : undefined
        return (
            <PanelWizard
                panels={['aoi', 'dates', 'sources']}
                initialized={initialized}
                onDone={() => setInitialized(recipeId)}>
                {initialized ? <ChartPixel/> : null}
                <Retrieve/>

                <Aoi layerIndex={2}/>
                <Dates/>
                <Sources/>
                {sensor
                    ? <RadarOptions
                        sensor={sensor}
                        defaultOrbits={defaultOrbits}
                        modelToApply={(values, saved) => applyRadarPreprocessing(defaultOrbits, values, saved)}
                    />
                    : <OpticalOptions
                        className={styles.preprocess}
                        title={msg('process.timeSeries.panel.preprocess.title')}
                        modelToApply={applyPreprocessing}
                        forCollection
                    />}
                <Options/>

                <Toolbar
                    vertical
                    placement='top-right'
                    className={styles.top}>
                    <ChartPixelButton
                        disabled={!initialized}
                        tooltipKey='process.landTrendr.chartPixel'
                        onPixelSelected={latLng => this.recipeActions.setChartPixel(latLng)}/>
                    <RetrieveButton/>
                </Toolbar>
                <Toolbar
                    vertical
                    placement='bottom-right'
                    className={styles.bottom}>
                    <Toolbar.ActivationButton
                        id='aoi'
                        label={msg('process.mosaic.panel.areaOfInterest.button')}
                        tooltip={msg('process.mosaic.panel.areaOfInterest.tooltip')}
                        disabled={!initialized}
                        panel/>
                    <Toolbar.ActivationButton
                        id='dates'
                        label={msg('process.landTrendr.panel.dates.button')}
                        tooltip={msg('process.landTrendr.panel.dates.tooltip')}
                        disabled={!initialized}
                        panel/>
                    <SectionButton
                        id='sources'
                        label={msg('process.landTrendr.panel.sources.button')}
                        tooltip={msg('process.landTrendr.panel.sources.tooltip')}
                        disabled={!initialized}
                        panel/>
                    <Toolbar.ActivationButton
                        id='options'
                        label={msg('process.timeSeries.panel.preprocess.button')}
                        tooltip={msg('process.timeSeries.panel.preprocess.tooltip')}
                        panel/>
                    <Toolbar.ActivationButton
                        id='landTrendrOptions'
                        label={msg('process.landTrendr.panel.options.button')}
                        tooltip={msg('process.landTrendr.panel.options.tooltip')}
                        panel/>
                </Toolbar>
            </PanelWizard>
        )
    }
}

const OpticalOptions = createCompositeOptions({
    id: 'options'
})

export const LandTrendrToolbar = compose(
    _LandTrendrToolbar,
    withRecipe(mapRecipeToProps)
)
