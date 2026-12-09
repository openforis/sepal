import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'
import {asapScheduler, delay, distinctUntilChanged, filter, fromEvent, map, merge, observeOn, sample, shareReplay, skipUntil, switchMap, throttleTime, timer} from 'rxjs'

import {asFunctionalComponent} from '~/classComponent'
import {compose} from '~/compose'
import {withContext} from '~/context'
import {withEnabled} from '~/enabled'
import {withSubscriptions} from '~/subscription'

import styles from './blurDetector.module.css'
import {isOverElement} from './dom'
import {withEventShield} from './eventShield'
import {getNotificationsContainer} from './notificationsContainer'

const ANIMATION_DURATION_MS = 250
const SKIP_INITIAL_EVENTS_MS = 100

// Mount-ordered stack of all BlurDetectors, so that only the top-most one (i.e. the most
// recently mounted overlay) reacts to blur events. This covers stacked overlays that are
// not nested in the React tree (e.g. a modal confirmation on top of a modal panel), which
// the context-based parent disabling cannot reach. A detector in what is not shown - a tab not
// selected, a section left - takes no part: neither reacting, nor keeping the one shown from it.
const blurDetectorStack = []

const Context = React.createContext()

export const withBlurDetector = withContext(Context, 'blurDetector')

// Whether an overlay the element is not part of, such as an open popup, is shown above everything else. A key meant
// for the element would then act out of sight, and moving the focus to it would close the overlay.
export const isUnderOverlay = element => {
    const top = _.findLast(blurDetectorStack, detector => detector.isShown())
    return !!top && !top.ref.current?.contains(element)
}

class _BlurDetector extends React.Component {
    enabled = true

    // Elements that belong to this detector but render outside its subtree - a tooltip popup in the global
    // portal, say. Registering returns the release, so a caller can always give back exactly what it took, to
    // the detector that took it, whatever the context has become since.
    excludedElements = new Set()

    state = {
        fadeOut: false
    }

    constructor(props) {
        super(props)
        this.ref = props.forwardedRef || React.createRef()
        this.setEnabled = this.setEnabled.bind(this)
        this.isEnabled = this.isEnabled.bind(this)
        this.excludeElement = this.excludeElement.bind(this)
        this.onBlur = this.onBlur.bind(this)
        this.blurStart = this.blurStart.bind(this)
        this.blurStop = this.blurStop.bind(this)
    }

    render() {
        const {className, style, children, onClick, inert} = this.props
        const {fadeOut} = this.state
        return (
            <div
                inert={inert}
                ref={this.ref}
                className={[
                    className,
                    styles.container,
                    fadeOut ? styles.fadeOut : null
                ].join(' ')}
                style={{...style, '--animation-duration-ms': ANIMATION_DURATION_MS}}
                onClick={onClick}>
                <Context.Provider value={{setEnabled: this.setEnabled, excludeElement: this.excludeElement}}>
                    {children}
                </Context.Provider>
            </div>
        )
    }

    setEnabled(enabled) {
        return this.enabled = enabled
    }

    excludeElement(element) {
        if (!element) {
            return () => {}
        }
        this.excludedElements.add(element)
        return () => this.excludedElements.delete(element)
    }
    
    blurStart() {
        this.setState({fadeOut: true})
    }
    
    blurStop() {
        this.setState({fadeOut: false})
    }

    componentDidMount() {
        const {autoBlurTimeout, fadeOut, onBlur, addSubscription, eventShield} = this.props
        blurDetectorStack.push(this)
        this.setParentEnabled(false)
        if (onBlur) {
            addSubscription(
                merge(
                    fromEvent(document, 'mousedown', {capture: true}),
                    // Explicitly set passive: false for touchstart events (default is true)
                    // https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener
                    fromEvent(document, 'touchstart', {capture: true, passive: false}),
                    fromEvent(document, 'focus', {capture: true}).pipe(
                        // Focus events without relatedTarget are fired when the window itself
                        // regains focus (e.g. switching browser tab and back), as opposed to
                        // the user moving focus within the page. Ignore them.
                        filter(e => !!e.relatedTarget),
                        // An element autofocused while an overlay mounts takes focus before that
                        // overlay's detector registers, as children mount first. Deciding after
                        // the commit lets the new detector claim it.
                        observeOn(asapScheduler)
                    )
                ).pipe(
                    skipUntil(timer(SKIP_INITIAL_EVENTS_MS)),
                    filter(this.isEnabled),
                    filter(e => this.isWithinBoundary(e)),
                    filter(e => !this.isOver(e))
                ).subscribe(e => {
                    e.preventDefault()
                    this.onBlur(e)
                })
            )
            if (autoBlurTimeout) {
                const over$ = fromEvent(document, 'mousemove').pipe(
                    throttleTime(16),
                    map(e => this.isOver(e)),
                    distinctUntilChanged(),
                    shareReplay({bufferSize: 1, refCount: true})
                )
                const enter$ = over$.pipe(
                    filter(over => over)
                )
                const leave$ = eventShield.enabled$.pipe(
                    switchMap(enabled => enabled
                        ? over$.pipe(
                            sample(eventShield.enabled$.pipe(
                                filter(enabled => !enabled)
                            ))
                        )
                        : over$
                    ),
                    filter(over => !over)
                )
                const away$ = enter$.pipe(
                    switchMap(() => leave$.pipe(
                        delay(autoBlurTimeout)
                    ))
                )
                addSubscription(
                    away$.subscribe(this.onBlur)
                )
                if (fadeOut) {
                    addSubscription(
                        enter$.subscribe(this.blurStop),
                        enter$.pipe(
                            switchMap(() => leave$.pipe(
                                delay(autoBlurTimeout - ANIMATION_DURATION_MS)
                            ))
                        ).subscribe(this.blurStart),
                    )
                }
            }
        }
    }

    componentWillUnmount() {
        _.pull(blurDetectorStack, this)
        this.setParentEnabled(true)
    }

    onBlur(e) {
        const {onBlur} = this.props
        if (onBlur) {
            onBlur(e)
        }
    }

    setParentEnabled(enabled) {
        const {blurDetector} = this.props
        if (blurDetector) {
            blurDetector.setEnabled(enabled)
        }
    }

    isEnabled() {
        return this.enabled && this.isShown() && this.isTopMost()
    }

    isShown() {
        return this.props.enabled !== false && !this.props.disabled
    }

    isTopMost() {
        return _.findLast(blurDetectorStack, detector => detector.isShown()) === this
    }

    // Only what happens within the boundary, where one is given, is outside this detector: a tab's dialog is not
    // dismissed by a click or focus outside its tab.
    isWithinBoundary(e) {
        const {boundary} = this.props
        if (!boundary) {
            return true
        }
        const element = boundary()
        return !!element && isOverElement(e, element)
    }
    
    // Notifications float above every overlay: acting on one (a button in a warning, say) is
    // never a click outside the overlay.
    isOver(e) {
        return this.isRefEvent(e) || this.isExcludedEvent(e) || this.isNotificationEvent(e)
    }

    isNotificationEvent(e) {
        const notifications = getNotificationsContainer()
        return !!notifications && isOverElement(e, notifications)
    }

    isRefEvent(e) {
        return isOverElement(e, this.ref.current)
    }

    isExcludedEvent(e) {
        const {exclude} = this.props
        return _.some(
            [..._.castArray(exclude), ...this.excludedElements],
            element => element && isOverElement(e, element)
        )
    }
}

export const BlurDetector = compose(
    _BlurDetector,
    withBlurDetector(),
    withEventShield(),
    withSubscriptions(),
    withEnabled(),
    asFunctionalComponent({
        autoBlurTimeout: 2000
    })
)

BlurDetector.propTypes = {
    children: PropTypes.any.isRequired,
    autoBlurTimeout: PropTypes.number,
    // Where events outside the detector count, as a function returning the element; everywhere when not given.
    boundary: PropTypes.func,
    className: PropTypes.string,
    disabled: PropTypes.bool,
    exclude: PropTypes.any,
    fadeOut: PropTypes.any,
    inert: PropTypes.bool,
    style: PropTypes.object,
    onBlur: PropTypes.func,
    onClick: PropTypes.func
}
