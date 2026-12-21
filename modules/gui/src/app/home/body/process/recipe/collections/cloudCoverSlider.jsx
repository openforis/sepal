import PropTypes from 'prop-types'

import {msg} from '~/translate'
import {Form} from '~/widget/form'

export const CloudCoverSlider = ({input}) => (
    <Form.Slider
        label={msg('process.changeAlerts.panel.sources.form.cloudPercentageThreshold.label')}
        tooltip={msg('process.changeAlerts.panel.sources.form.cloudPercentageThreshold.tooltip')}
        input={input}
        minValue={0}
        maxValue={100}
        ticks={[0, 10, 25, 50, 75, 90, 100]}
        range='low'
        info={value => msg('process.changeAlerts.panel.sources.form.cloudPercentageThreshold.value', {value})}
    />
)

CloudCoverSlider.propTypes = {input: PropTypes.object.isRequired}
