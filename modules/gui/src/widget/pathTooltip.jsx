import PropTypes from 'prop-types'

import styles from './pathTooltip.module.css'

const SEPARATOR = '/'

export const PathTooltip = ({path}) => (
    <span className={styles.path}>
        {path.split(SEPARATOR).filter(name => name).map((name, level) =>
            <span key={level} className={styles.level} style={{'--level': level}}>
                {SEPARATOR}{name}
            </span>
        )}
    </span>
)

PathTooltip.propTypes = {
    path: PropTypes.string.isRequired
}
