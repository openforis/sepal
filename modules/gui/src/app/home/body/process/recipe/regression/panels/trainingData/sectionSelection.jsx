import PropTypes from 'prop-types'
import React from 'react'

import {GEDI_CALIBRATED} from '#sepal/recipe/regression/gediCalibration'
import {msg} from '~/translate'
import {ExperimentalLabel} from '~/widget/experimentalLabel'
import {Form} from '~/widget/form'

export class SectionSelection extends React.Component {
    render() {
        const {section} = this.props

        const options = [
            {
                value: 'EE_TABLE',
                label: msg('process.classification.panel.trainingData.type.EE_TABLE.label'),
                tooltip: msg('process.classification.panel.trainingData.type.EE_TABLE.tooltip'),
            },
            {
                value: 'SAMPLE_IMAGE',
                label: msg('process.regression.panel.trainingData.type.SAMPLE_IMAGE.label'),
                tooltip: msg('process.regression.panel.trainingData.type.SAMPLE_IMAGE.tooltip'),
            },
            {
                value: 'RECIPE',
                label: msg('process.classification.panel.trainingData.type.RECIPE.label'),
                tooltip: msg('process.classification.panel.trainingData.type.RECIPE.tooltip'),
            },
            {
                value: GEDI_CALIBRATED,
                label: (
                    <ExperimentalLabel
                        label={msg('process.regression.panel.trainingData.type.GEDI_CALIBRATED.label')}
                        alignment='center'
                    />
                ),
                tooltip: [
                    msg('process.regression.panel.trainingData.type.GEDI_CALIBRATED.tooltip'),
                    msg('process.regression.panel.trainingData.type.GEDI_CALIBRATED.experimental')
                ],
            }
        ]
        return (
            <Form.Buttons
                look='transparent'
                shape='pill'
                layout='vertical'
                alignment='fill'
                air='more'
                input={section}
                options={options}/>
        )
    }
}

SectionSelection.propTypes = {
    section: PropTypes.object.isRequired
}
