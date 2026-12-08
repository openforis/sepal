import React from 'react'

import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {landTrendrScale} from '#sepal/recipe/type/landTrendr'
import {groupedBandPresentation} from '~/app/home/body/process/recipe/landTrendr/bands'
import {retrieveTask} from '~/app/home/body/process/recipe/landTrendr/landTrendrRecipe'
import {MosaicRetrievePanel} from '~/app/home/body/process/recipe/retrieve/retrievePanel'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {compose} from '~/compose'

const mapRecipeToProps = ({model}) => ({
    scale: landTrendrScale(model),
    radar: Boolean(radarCollectionSensor(model?.sources?.dataSets))
})

class _Retrieve extends React.Component {
    render() {
        const {scale, radar} = this.props
        return (
            <MosaicRetrievePanel
                bandOptions={groupedBandPresentation({radar})}
                defaultScale={scale}
                toSepal
                toEE
                toDrive
                task={radar ? {...retrieveTask, dataSetType: 'RADAR'} : retrieveTask}
            />
        )
    }
}

export const Retrieve = compose(
    _Retrieve,
    withRecipe(mapRecipeToProps)
)

Retrieve.propTypes = {}
