import PropTypes from 'prop-types'

import {msg} from '~/translate'
import {Layout} from '~/widget/layout'
import {Tag} from '~/widget/tag'

import styles from './experimentalLabel.module.css'

// The light blue of the usage charts.
const COLOR = '#4FC3F7'

// A name, such as an option's, followed by a tag saying it is experimental. Inside a button with a tooltip of its
// own, leave out the tooltip and say it in the button's: both would open together.
export const ExperimentalLabel = ({label, tooltip, alignment}) =>
    <Layout type='horizontal-nowrap' spacing='compact' alignment={alignment}>
        <span className={styles.label}>{label}</span>
        <Tag
            size='x-small'
            air='less'
            color={COLOR}
            icon='flask'
            label={msg('widget.experimental.label')}
            tooltip={tooltip}
            tooltipPlacement='bottom'
        />
    </Layout>

ExperimentalLabel.propTypes = {
    label: PropTypes.any.isRequired,
    alignment: PropTypes.string,
    tooltip: PropTypes.any
}
