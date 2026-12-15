import PropTypes from 'prop-types'
import React from 'react'

import {compose} from '~/compose'
import {connect} from '~/connect'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {ToolbarActivationButton} from '~/widget/toolbar/toolbarActivationButton'

import {withRecipe} from '../../recipeContext'
import {withRecipeReads} from '../../sourceRuntime/sourceRuntimeContext'

const mapRecipeToProps = recipe => ({
    recipe,
    initialized: selectFrom(recipe, 'ui.initialized')
})

class _RetrieveButton extends React.Component {
    render() {
        const {initialized, disabled, tooltip} = this.props
        return (
            <ToolbarActivationButton
                id='retrieve'
                icon='cloud-download-alt'
                panel
                disabled={!initialized || disabled}
                tooltip={tooltip || msg('process.retrieve.tooltip')}
                tooltipAllowedWhenDisabled
            />
        )
    }
}

// Not offered while Retrieve's prerequisites are being checked or are not met (operationAvailability.js).
const mapStateToProps = (state, {recipe, sourceRuntime, recipeRetrieve, disabled}) => ({
    disabled: disabled || !recipeRetrieve.availability({
        state, recipe, evidenceOwnerOf: id => sourceRuntime?.evidenceOwnerOf(id), heldFor: key => sourceRuntime?.heldFor(key), now: Date.now()
    }).available
})

export const RetrieveButton = compose(
    _RetrieveButton,
    connect(mapStateToProps),
    withRecipeReads(),
    withRecipe(mapRecipeToProps)
)

RetrieveButton.propTypes = {
    disabled: PropTypes.any,
    tooltip: PropTypes.any
}
