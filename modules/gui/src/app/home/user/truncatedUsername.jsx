import PropTypes from 'prop-types'
import React from 'react'

import {copyToClipboard} from '~/clipboard'

import styles from './truncatedUsername.module.css'

const ACKNOWLEDGEMENT_MS = 1000

// A username given a fixed width, so what shows it is as wide whichever names it shows. One that does not fit is
// cut, and shown in full over what follows it while hovered. Clicking it copies it.
export class TruncatedUsername extends React.Component {
    timeout = null

    state = {copied: false}

    render() {
        const {username} = this.props
        const {copied} = this.state
        return (
            <span
                className={[styles.username, copied ? styles.copied : null].join(' ')}
                onClick={() => this.copy()}>
                <span className={styles.text}>{username}</span>
            </span>
        )
    }

    componentWillUnmount() {
        clearTimeout(this.timeout)
    }

    copy() {
        const {username} = this.props
        copyToClipboard(username).then(success => success && this.acknowledge())
    }

    acknowledge() {
        clearTimeout(this.timeout)
        this.setState({copied: true})
        this.timeout = setTimeout(() => this.setState({copied: false}), ACKNOWLEDGEMENT_MS)
    }
}

TruncatedUsername.propTypes = {
    username: PropTypes.string.isRequired
}
