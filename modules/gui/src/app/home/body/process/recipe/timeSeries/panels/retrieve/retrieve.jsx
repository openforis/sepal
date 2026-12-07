import PropTypes from 'prop-types'
import React from 'react'

import {isClassifiedOutput} from '#sepal/recipe/classifiedOutputs'
import {MosaicRetrievePanel} from '~/app/home/body/process/recipe/retrieve/retrievePanel'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {withRecipeReads} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {groupedBandOptions, toDataSetIds} from '~/sources'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'

import {draftDisagreementsOfState} from '../../../../sourceRuntime/recordCurrency'
import {chosenBandLabel, classificationNaming, selectedClassificationId, selectedClassificationOfState} from '../../../collections/selectedClassification'
import {RecipeActions} from '../../timeSeriesRecipe'

// A download is held, whatever indicators it names, to the recipe's image output - the analysis prerequisites of its
// type among it (type/timeSeries.js) - as the server holds it (modules/gee/src/jobs/task/export/timeSeries.js). The
// shared panel reads, watches and judges that output as it does any recipe's (retrievePanel.jsx); what is particular
// here is what indicators are offered, and holding a selection to them.

const mapRecipeToProps = recipe =>
    ({
        recipeId: recipe.id,
        recipe
    })

// What is offered of the Classification its Sources select, as the output read of what is retrieved resolved it.
const mapStateToProps = (state, {recipe, sourceRuntime, recipeRetrieve}) =>
    offeredClassificationOfState(state, recipe, recipeRetrieve.retrievedRecordOf(state, recipe.id, sourceRuntime))

class _Retrieve extends React.Component {
    constructor(props) {
        super(props)
        this.requestGate = this.requestGate.bind(this)
    }

    render() {
        const {options, pending} = requestOffer(this.props.recipe, this.props)
        return (
            <MosaicRetrievePanel
                requestOptions={options}
                pendingRequestOptions={pending}
                requestLabel={value => chosenBandLabel(classificationNaming(this.props.recipe), value)}
                requestGate={this.requestGate}
                defaultScale={30}
                defaultTileSize={2}
                defaultShardSize={256}
                defaultFileDimensionsMultiple={2}
                toSepal
                allowTiling
                sitsOutput
                onRetrieve={retrieveOptions => this.retrieve(retrieveOptions)}
            />
        )
    }

    // A selection is held, read from the session as given, with the recipe as it holds it then, while it names an
    // indicator not offered, or not yet established. A submission is judged by the same, so what is offered is judged as
    // it stands then, not as last rendered.
    requestGate(state, selected) {
        const {recipeId, sourceRuntime, recipeRetrieve} = this.props
        const recipe = selectFrom(state, ['process.loadedRecipes', recipeId])
        if (!recipe) {
            return null
        }
        const recordOf = recipeRetrieve.retrievedRecordOf(state, recipeId, sourceRuntime)
        return offerHoldOf(selected, requestOffer(recipe, offeredClassificationOfState(state, recipe, recordOf)))
    }

    retrieve(retrieveOptions) {
        const {recipeId} = this.props
        return RecipeActions(recipeId).retrieve(retrieveOptions)
    }
}

// What is offered of the Classification its Sources select, as the session holds it or as `recordOf` resolved it
// (selectedClassificationOfState). The download is run from storage's copy, so what a draft of it offers is not
// established until storage agrees (draftDisagreementsOfState).
const offeredClassificationOfState = (state, recipe, recordOf) => {
    const id = selectedClassificationId(recipe)
    return {
        ...selectedClassificationOfState(state, recipe, recordOf),
        classificationDraft: Boolean(id) && draftDisagreementsOfState(state, [id]).length > 0
    }
}

// The indicators a time series is downloaded for are measures of its collection, not bands of an image this recipe
// outputs, so the options are the whole truth of what may be asked for: {options, pending}. While the Classification is
// not yet read, or known only by a draft storage does not hold yet, the outputs offered of it are not established
// (`pending`): while it is not read none is, and what is selected is kept, and held, as the panel keeps it.
const requestOffer = (recipe, {classificationLegend, classifierType, classifier, classificationResolved, classificationDraft}) => {
    const options = groupedBandOptions({
        dataSets: toDataSetIds(selectFrom(recipe, 'model.sources.dataSets')),
        corrections: selectFrom(recipe, 'model.options.corrections'),
        classification: {classifierType, classifier, classificationLegend, include: ['regression', 'probabilities']}
    })
    const pending = classificationResolved && !classificationDraft
        ? undefined
        : options.flat().map(({value}) => value).filter(isClassifiedOutput)
    return {options, pending}
}

// A selection naming indicators not offered is held, naming them; one naming indicators not yet established waits.
const offerHoldOf = (selected, {options, pending}) => {
    const offered = options.flat().map(({value}) => value)
    const unoffered = selected.filter(value => !offered.includes(value))
    if (unoffered.length) {
        return {wait: false, message: msg('process.retrieve.form.bands.unavailable', {bands: unoffered.join(', ')})}
    }
    return selected.some(value => pending?.includes(value))
        ? {wait: true, message: msg('process.retrieve.form.bands.checking')}
        : null
}

export const Retrieve = compose(
    _Retrieve,
    connect(mapStateToProps),
    withRecipeReads(),
    withRecipe(mapRecipeToProps)
)

Retrieve.propTypes = {
    recipeId: PropTypes.string
}
