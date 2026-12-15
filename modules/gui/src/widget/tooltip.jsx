import './tooltip.css'
import 'rc-tooltip/assets/bootstrap.css'

import _ from 'lodash'
import PropTypes from 'prop-types'
import RcTooltip from 'rc-tooltip'
import React from 'react'

import {asFunctionalComponent} from '~/classComponent'
import {compose} from '~/compose'
import {withBlurDetector} from '~/widget/blurDetector'
import {withModalInteraction} from '~/widget/panel/modalScope'
import {isMobile} from '~/widget/userAgent'

import {DEFAULT_PORTAL_CONTAINER_ID} from './portal'
import styles from './tooltip.module.css'

const CLOSE_DELAY_MS = 250

class _Tooltip extends React.Component {
    constructor(props) {
        super(props)
        this.close = this.close.bind(this)
        this.onVisibleChange = this.onVisibleChange.bind(this)
        this.onPopupAlign = this.onPopupAlign.bind(this)
        this.afterVisibleChange = this.afterVisibleChange.bind(this)
    }

    closeTimeout = null

    // The popup renders into the global portal, outside the panel that owns the trigger. Registering it with the
    // nearest detector is what makes using the tooltip count as staying inside that panel.
    popup = null
    releasePopup = null

    state = {
        visible: true
    }

    // Whether the tooltip last said it opened, for an owner that keeps it open to hear when a dialog closes it.
    open = false

    // A dialog covering the tooltip closes it but keeps the wrapper: dropping it would rebuild what it wraps,
    // taking the focus from it.
    render() {
        const {enabled = true, interactionEnabled = true, modalScope: _modalScope, tabDialogs: _tabDialogs, placement, disabled, delay, clickTrigger, hoverTrigger, focusTrigger, allowFullWidth, pointerPassThrough, destroyTooltipOnHide, onVisibleChange: _onVisibleChange, afterVisibleChange: _afterVisibleChange, onPopupAlign: _onPopupAlign, blurDetector: _blurDetector, children, ...otherProps} = this.props
        const {visible} = this.state
        // A touch screen has no hover, so a tooltip opens on a tap there, unless its target acts on taps itself.
        const click = clickTrigger ?? isMobile()
        const trigger = _.compact([
            focusTrigger ? 'focus' : '',
            click ? 'click' : '',
            hoverTrigger && !isMobile() ? 'hover' : ''
        ])
        const msg = this.getMsg()
        return msg && !disabled && visible && enabled
            ? (
                <RcTooltip
                    overlay={msg}
                    placement={placement}
                    mouseEnterDelay={click ? 0 : delay / 1000}
                    trigger={interactionEnabled ? trigger : []}
                    destroyTooltipOnHide={destroyTooltipOnHide}
                    onVisibleChange={this.onVisibleChange}
                    afterVisibleChange={this.afterVisibleChange}
                    onPopupAlign={this.onPopupAlign}
                    styles={{
                        // Lets the pointer reach what a hovered tooltip covers; a tapped one takes it, to be scrolled.
                        root: pointerPassThrough && !click ? {pointerEvents: 'none'} : undefined,
                        // The screen's edges still bound it (tooltip.css).
                        body: allowFullWidth ? {maxWidth: 'none'} : undefined
                    }}
                    getTooltipContainer={() => document.getElementById(DEFAULT_PORTAL_CONTAINER_ID)}
                    // Above everything, notifications (z-index 2, rendered after the portal) included.
                    zIndex={3}
                    {...otherProps}
                    {...(interactionEnabled ? {} : {visible: false})}>
                    {children}
                </RcTooltip>
            )
            : children
    }

    onVisibleChange(visible) {
        const {onVisibleChange} = this.props
        this.open = visible
        onVisibleChange && onVisibleChange(visible)
    }

    close() {
        this.closeTimeout = setTimeout(() => this.setState({visible: false}), CLOSE_DELAY_MS)
    }

    // Realigning the same popup for the same owner must not register it twice; a different popup or a different
    // owner releases the previous registration first.
    onPopupAlign(popup, align) {
        const {blurDetector, onPopupAlign} = this.props
        if (popup !== this.popup || blurDetector !== this.blurDetector) {
            this.release()
            this.popup = popup
            this.blurDetector = blurDetector
            this.releasePopup = blurDetector ? blurDetector.excludeElement(popup) : null
        }
        onPopupAlign && onPopupAlign(popup, align)
    }

    afterVisibleChange(visible) {
        const {afterVisibleChange} = this.props
        if (!visible) {
            this.release()
        }
        afterVisibleChange && afterVisibleChange(visible)
    }

    release() {
        this.releasePopup && this.releasePopup()
        this.releasePopup = null
        this.popup = null
        this.blurDetector = null
    }

    getMsg() {
        const {msg} = this.props
        if (_.isArray(msg)) {
            return _.compact(msg).map((msg, line) => (
                <div key={line} className={styles.block}>{msg}</div>
            ))
        }
        if (_.isFunction(msg)) {
            return msg({close: this.close})
        }
        return msg
    }

    componentDidUpdate() {
        const {visible} = this.state
        if (this.props.enabled === false || this.props.interactionEnabled === false || this.props.disabled) {
            this.release()
        }
        if (this.props.interactionEnabled === false && this.open) {
            this.onClosedByCover()
        }
        if (!visible) {
            // visible should be false for one cycle only
            this.setState({visible: true})
        }
    }

    onClosedByCover() {
        const {onVisibleChange} = this.props
        this.open = false
        onVisibleChange && onVisibleChange(false)
    }

    componentWillUnmount() {
        this.release()
        if (this.closeTimeout) {
            clearTimeout(this.closeTimeout)
        }
    }
}

export const Tooltip = compose(
    _Tooltip,
    withBlurDetector(),
    withModalInteraction(),
    asFunctionalComponent({
        hoverTrigger: true,
        focusTrigger: false,
        delay: 750,
        disabled: false,
        placement: 'top',
        destroyTooltipOnHide: true
    })
)

Tooltip.propTypes = {
    afterVisibleChange: PropTypes.func,
    allowFullWidth: PropTypes.any,
    bottom: PropTypes.bool,
    bottomLeft: PropTypes.bool,
    bottomRight: PropTypes.bool,
    children: PropTypes.any,
    clickTrigger: PropTypes.any,
    delay: PropTypes.number,
    destroyTooltipOnHide: PropTypes.any,
    disabled: PropTypes.bool,
    focusTrigger: PropTypes.any,
    hoverTrigger: PropTypes.any,
    left: PropTypes.bool,
    msg: PropTypes.any,
    onPopupAlign: PropTypes.func,
    pointerPassThrough: PropTypes.any,
    placement: PropTypes.oneOf(['top', 'topRight', 'right', 'bottomRight', 'bottom', 'bottomLeft', 'left', 'topLeft']),
    right: PropTypes.bool,
    top: PropTypes.bool,
    topLeft: PropTypes.bool,
    topRight: PropTypes.bool,
    // Passed through to rc-tooltip: false holds the popup hidden without unwrapping the children.
    visible: PropTypes.bool,
    onVisibleChange: PropTypes.func
}
