import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'
import {from, of, throwError} from 'rxjs'

import {withContext} from '~/context'
import {getLogger} from '~/log'

const log = getLogger('recaptcha')

const Context = React.createContext()

const isEnabled = siteKey => Boolean(siteKey?.trim())
    && siteKey !== '${GOOGLE_RECAPTCHA_SITE_KEY}'
    && siteKey !== '%VITE_GOOGLE_RECAPTCHA_SITE_KEY%'

export const withRecaptcha = withContext(Context, 'recaptcha')

export class Recaptcha extends React.Component {
    state = {
        loaded: false
    }

    constructor(props) {
        super(props)
        this.handleLoaded = this.handleLoaded.bind(this)
        this.recaptcha$ = this.recaptcha$.bind(this)
    }

    render() {
        const {siteKey, children} = this.props
        const {loaded} = this.state
        const enabled = isEnabled(siteKey)
        return loaded || !enabled ? (
            <Context.Provider value={{recaptcha$: this.recaptcha$}}>
                {enabled ? (
                    <div
                        className="g-recaptcha"
                        data-sitekey={siteKey}
                        data-size="invisible"
                    />
                ) : null}
                {children}
            </Context.Provider>
        ) : null
    }

    recaptcha$(action) {
        const {siteKey} = this.props
        if (!isEnabled(siteKey)) {
            return of(undefined)
        }
        log.debug(`Requesting reCAPTCHA assessment: ${action}`)
        try {
            return from(window.grecaptcha.enterprise.execute(siteKey, {action})) // Enterprise
        } catch (error) {
            log.error('Cannot request reCAPTCHA assessment', error)
            return throwError(() => error)
        }
    }

    componentDidMount() {
        this.loadRecaptcha()
    }

    componentWillUnmount() {
        this.removeRecaptchaBadge()
    }

    removeRecaptchaBadge() {
        const recaptchaBadge = document.getElementsByClassName('grecaptcha-badge')
        recaptchaBadge && _.forEach(recaptchaBadge, element => element.remove())
    }

    loadRecaptcha() {
        const {siteKey} = this.props
        if (!isEnabled(siteKey)) {
            return
        }
        log.debug('Loading Google reCAPTCHA')
        if (!window.grecaptcha) {
            const script = document.createElement('script')
            script.setAttribute('type', 'text/javascript')
            script.setAttribute('src', `https://www.google.com/recaptcha/enterprise.js?render=${siteKey}`)
            script.addEventListener('load', this.handleLoaded)
            document.body.appendChild(script)
        } else {
            log.debug('Google reCAPTCHA already loaded')
        }
    }

    handleLoaded() {
        window.grecaptcha.enterprise.ready(() => {
            log.debug('Google reCAPTCHA enterprise loaded')
            this.setState({loaded: true})
        })
    }
}

Recaptcha.propTypes = {
    siteKey: PropTypes.string,
    children: PropTypes.any
}
