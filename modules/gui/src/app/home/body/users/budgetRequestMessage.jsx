import PropTypes from 'prop-types'

import styles from './budgetRequestMessage.module.css'

// What the user wrote to justify a budget update request.
export const BudgetRequestMessage = ({message}) =>
    <div className={styles.message}>{message}</div>

BudgetRequestMessage.propTypes = {
    message: PropTypes.string
}
