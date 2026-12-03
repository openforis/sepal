import React from 'react'

import {INPUT_IMAGE} from '#sepal/recipe/source/inputImagery'
import {recipe} from '~/app/home/body/process/recipeContext'
import {Map} from '~/app/home/map/map'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'

import {inputImageryRequirements} from '../../panels/inputImagery/inputImageryRequirements'
import {Aoi} from '../map/aoi'
import {initializeLayers} from '../map/recipeImageLayerSource'
import {getDefaultModel} from './bandMathRecipe'
import {bandMathRequirements} from './bandMathRequirements'
import {bandMathDerivations} from './derivations'
import {bandMathInputReferences} from './inputReferences'
import {BandMathToolbar} from './panels/bandMathToolbar'
import {getPreSetVisualizations} from './visualizations'

const mapRecipeToProps = recipe => ({
    images: selectFrom(recipe, 'model.inputImagery.images'),
    savedLayers: selectFrom(recipe, 'layers')
})

class _BandMath extends React.Component {
    constructor(props) {
        super(props)
        const {savedLayers, recipeId} = props
        initializeLayers({
            recipeId,
            savedLayers
        })
    }

    render() {
        const {images} = this.props
        return (
            <Map>
                <BandMathToolbar/>
                <Aoi value={images && images.length && images[0]}/>
            </Map>
        )
    }
}

const BandMath = compose(
    _BandMath,
    recipe({getDefaultModel, mapRecipeToProps})
)

export default () => ({
    id: 'BAND_MATH',
    // The images it reads that the layout shows (mapLayout/dependencyLayerSources.js).
    dependencyLayerRoles: [INPUT_IMAGE],
    labels: {
        name: msg('process.bandMath.create'),
        creationDescription: msg('process.bandMath.description'),
        tabPlaceholder: msg('process.bandMath.tabPlaceholder'),
    },
    components: {
        recipe: BandMath
    },
    imageSource: true,
    // A band an input includes is refused where it is included: at the input itself.
    sourceRequirements: [...bandMathRequirements, ...inputImageryRequirements(({path}) => path[3])],
    derivedResults: bandMathDerivations,
    inputReferences: bandMathInputReferences,
    getDateRange(_recipe) {
        return null
    },
    getPreSetVisualizations
})
