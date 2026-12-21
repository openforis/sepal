import _ from 'lodash'
import React from 'react'

import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {setInitialized} from '~/app/home/body/process/recipe'
import {Dates} from '~/app/home/body/process/recipe/ccdc/panels/dates/dates'
import {Retrieve} from '~/app/home/body/process/recipe/ccdc/panels/retrieve/retrieve'
import {Sources} from '~/app/home/body/process/recipe/ccdc/panels/sources/sources'
import {ChartPixelButton} from '~/app/home/body/process/recipe/charts/chartPixelButton'
import {Aoi} from '~/app/home/body/process/recipe/mosaic/panels/aoi/aoi'
import {Options as RadarOptions} from '~/app/home/body/process/recipe/mosaic/panels/radarMosaicOptions/options'
import {createCompositeOptions} from '~/app/home/body/process/recipe/opticalMosaic/panels/compositeOptions/compositeOptions'
import {Options as PlanetOptions} from '~/app/home/body/process/recipe/planetMosaic/panels/options/options'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {PanelWizard} from '~/widget/panelWizard'
import {Toolbar} from '~/widget/toolbar/toolbar'

import {SectionButton} from '../../requirements/sectionButton'
import {RetrieveButton} from '../../retrieve/retrieveButton'
import {RecipeActions} from '../ccdcRecipe'
import styles from './ccdcToolbar.module.css'
import {CHART_OPERATIONS, ChartPixel} from './chartPixel'
import {Options} from './options/options'

const mapRecipeToProps = recipe => ({
    recipeId: recipe.id,
    initialized: selectFrom(recipe, 'ui.initialized'),
    sources: selectFrom(recipe, 'model.sources'),
})

class _CcdcToolbar extends React.Component {
    constructor(props) {
        super(props)
        this.recipeActions = RecipeActions(props.recipeId)
    }

    render() {
        const {recipeId, initialized, sources} = this.props
        const dataSets = sources.dataSets || {}
        const radarSensor = radarCollectionSensor(dataSets)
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
                {radarSensor
                    ? <RadarOptions sensor={radarSensor}/>
                    : dataSets.PLANET
                        ? <PlanetOptions
                            title={msg('process.timeSeries.panel.preprocess.title')}
                            source={sources.dataSets['PLANET'][0]}
                            forCollection
                        />
                        : <OpticalOptions
                            title={msg('process.timeSeries.panel.preprocess.title')}
                            forCollection
                        />
                }
                <Options/>

                <Toolbar
                    vertical
                    placement='top-right'
                    className={styles.top}>
                    <ChartPixelButton
                        disabled={!initialized}
                        operations={CHART_OPERATIONS}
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
                        label={msg('process.ccdc.panel.dates.button')}
                        tooltip={msg('process.ccdc.panel.dates.tooltip')}
                        disabled={!initialized}
                        panel/>
                    <SectionButton
                        id='sources'
                        label={msg('process.ccdc.panel.sources.button')}
                        tooltip={msg('process.ccdc.panel.sources.tooltip')}
                        disabled={!initialized}
                        panel/>
                    <Toolbar.ActivationButton
                        id='options'
                        label={msg('process.ccdc.panel.preprocess.button')}
                        tooltip={msg('process.ccdc.panel.preprocess.tooltip')}
                        panel/>
                    <SectionButton
                        id='ccdcOptions'
                        label={msg('process.ccdc.panel.options.button')}
                        tooltip={msg('process.ccdc.panel.options.tooltip')}
                        panel/>
                </Toolbar>
            </PanelWizard>
        )
    }
}

const OpticalOptions = createCompositeOptions({
    id: 'options'
})

export const CcdcToolbar = compose(
    _CcdcToolbar,
    withRecipe(mapRecipeToProps)
)

CcdcToolbar.propTypes = {}
