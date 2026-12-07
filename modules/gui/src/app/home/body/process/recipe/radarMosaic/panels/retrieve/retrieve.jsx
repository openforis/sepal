import React from 'react'

import {ALOS_2} from '#sepal/recipe/radar/sensors'
import {radarMosaicSensor} from '#sepal/recipe/type/radarMosaic'
import {groupedBandPresentation} from '~/app/home/body/process/recipe/radarMosaic/bands'
import {retrieveTask} from '~/app/home/body/process/recipe/radarMosaic/radarMosaicRecipe'
import {MosaicRetrievePanel} from '~/app/home/body/process/recipe/retrieve/retrievePanel'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {compose} from '~/compose'

const mapRecipeToProps = recipe => ({recipe})

class _Retrieve extends React.Component {
    render() {
        const {recipe} = this.props
        return (
            <MosaicRetrievePanel
                bandOptions={this.bandOptions()}
                defaultScale={radarMosaicSensor(recipe.model) === ALOS_2 ? 25 : 20}
                toSepal
                toEE
                toDrive
                task={retrieveTask}
            />
        )
    }

    bandOptions() {
        const {recipe} = this.props
        return groupedBandPresentation(recipe)
    }
}

export const Retrieve = compose(
    _Retrieve,
    withRecipe(mapRecipeToProps)
)
    
Retrieve.propTypes = {}
