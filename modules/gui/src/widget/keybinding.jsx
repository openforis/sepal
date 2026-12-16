import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'
import {fromEvent} from 'rxjs'

import {compose} from '~/compose'
import {isEditable} from '~/widget/editable'
import {withModalInteraction} from '~/widget/panel/modalScope'

const keybindings = []

// A keymap's Character answers to any character typed without a command key, as typing to search does. A text
// field with the focus keeps its own.
const CHARACTER = 'Character'

const isCharacter = key => {
    const typed = key.replace(/^Shift\+/, '')
    return [...typed].length === 1 && typed !== ' ' && !isEditable(document.activeElement)
}

const getCandidateKeybindings = key =>
    _.filter(keybindings,
        keybinding => keybinding.isEnabled() && keybinding.handles(key)
    )

const getClosestKeybinding = keybindings =>
    _.first(keybindings)

const handle = (keybindings, event, key) => {
    const keybinding = getClosestKeybinding(keybindings)
    const handler = keybinding && keybinding.handler
    if (handler) {
        const handover = handler(event, key) === false
        if (handover) {
            const remainingKeybindings = _.without(keybindings, keybinding)
            if (remainingKeybindings.length) {
                handle(remainingKeybindings, event, key)
            }
        }
    }
}

const handleEvent = event => {
    const eventKey = [
        {key: 'Ctrl', value: event.ctrlKey},
        {key: 'Alt', value: event.altKey},
        {key: 'Shift', value: event.shiftKey},
        {key: 'Meta', value: event.metaKey}]
        .filter(({value}) => value)
        .map(({key}) => key)
        .concat([event.key])
        .join('+')
    handle(getCandidateKeybindings(eventKey), event, eventKey)
}

fromEvent(document, 'keydown').subscribe(
    event => handleEvent(event)
)

const add = keybinding =>
    keybindings.unshift(keybinding)

const remove = keybinding =>
    _.pull(keybindings, keybinding)

class _Keybinding extends React.Component {
    constructor(props) {
        super(props)
        this.handlesKey = this.handlesKey.bind(this)
        this.createKeybinding()
        add(this.keybinding)
    }

    createKeybinding() {
        this.keybinding = {
            isEnabled: () => !this.isDisabled() && this.props.interactionEnabled,
            handler: this.handle.bind(this),
            handles: this.handlesKey
        }
    }

    // A function is asked at keydown, so a binding can stand aside, leaving the key to the browser.
    isDisabled() {
        const {disabled} = this.props
        return _.isFunction(disabled) ? disabled() : disabled
    }

    handlesKey(key) {
        const {keymap} = this.props
        return keymap && (_.keys(keymap).includes(key) || (_.has(keymap, CHARACTER) && isCharacter(key)))
        // return keymap && keymap[key] // this doesn't work
    }

    getDefaultHandler() {
        const {keymap} = this.props
        return keymap && keymap.default
    }

    getCustomHandler(key) {
        const {keymap} = this.props
        return keymap && (keymap[key] || (isCharacter(key) ? keymap[CHARACTER] : undefined))
    }

    getHandler(key) {
        return this.getCustomHandler(key) || this.getDefaultHandler()
    }

    handle(event, key) {
        const handler = this.getHandler(key)
        if (handler) {
            event.preventDefault()
            return handler(event)
        }
    }

    render() {
        const {children} = this.props
        return children || null
    }

    componentWillUnmount() {
        remove(this.keybinding)
    }
}

export const Keybinding = compose(
    _Keybinding,
    withModalInteraction()
)

Keybinding.propTypes = {
    disabled: PropTypes.any,
    keymap: PropTypes.object
}
