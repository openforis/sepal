import PropTypes from 'prop-types'
import {useLayoutEffect, useRef, useState} from 'react'

import {msg} from '~/translate'
import {Icon} from '~/widget/icon'

import styles from './budgetRequestMessage.module.css'

// What the user wrote to justify a budget update request: its first lines, the rest behind a caret, which has
// nothing to open when all of it fits.
export const BudgetRequestMessage = ({message}) => {
    const ref = useRef()
    const [expanded, setExpanded] = useState(false)
    const [truncated, setTruncated] = useState(false)

    useLayoutEffect(() => {
        const element = ref.current
        if (element && !expanded) {
            setTruncated(element.scrollHeight > element.clientHeight)
        }
    }, [message, expanded])

    if (!message?.trim()) {
        return null
    }
    return (
        <div className={styles.message}>
            <button
                type='button'
                className={styles.caret}
                disabled={!expanded && !truncated}
                aria-expanded={expanded}
                aria-label={msg(`user.userAccount.budgetRequest.${expanded ? 'less' : 'more'}`)}
                onClick={() => setExpanded(!expanded)}>
                <Icon name='chevron-right' className={expanded ? styles.expanded : styles.collapsed}/>
            </button>
            <div ref={ref} className={[styles.text, expanded ? null : styles.collapsedText].join(' ')}>
                {message}
            </div>
        </div>
    )
}

BudgetRequestMessage.propTypes = {
    message: PropTypes.string
}
