import PropTypes from 'prop-types'

import {compose} from '~/compose'
import {connect} from '~/connect'
import {select} from '~/store'
import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {ButtonGroup} from '~/widget/buttonGroup'
import {Keybinding} from '~/widget/keybinding'

import styles from './historyButtons.module.css'
import {canRedo, canUndo, nextRedo, nextUndo, redo, undo} from './listHistory'

const mapStateToProps = () => ({
    history: select('process.listHistory')
})

// Caps Lock flips the case of Z, and macOS reports Cmd+Shift+Z in lower case. Keybinding names the modifiers
// in the order Ctrl, Alt, Shift, Meta, so Cmd+Shift+Z arrives as Shift+Meta+Z.
const KEYMAP = {
    'Ctrl+z': undo,
    'Ctrl+Z': undo,
    'Meta+z': undo,
    'Ctrl+Shift+Z': redo,
    'Ctrl+Shift+z': redo,
    'Shift+Meta+Z': redo,
    'Shift+Meta+z': redo,
    'Ctrl+y': redo
}

// The pair shows once either stack holds an action, so neither button takes the other's place.
const _HistoryButtons = ({history, dialogOpen}) =>
    <Keybinding
        disabled={() => !!dialogOpen || isEditable(document.activeElement)}
        keymap={KEYMAP}>
        {nextUndo(history) || nextRedo(history)
            ? <ButtonGroup spacing='none'>
                <Button
                    shape='pill'
                    icon='rotate-left'
                    disabled={!canUndo(history)}
                    tooltip={tooltip(nextUndo(history), 'undo', 'nothingToUndo')}
                    tooltipAllowedWhenDisabled
                    onClick={undo}/>
                <Button
                    shape='pill'
                    icon='rotate-right'
                    disabled={!canRedo(history)}
                    tooltip={tooltip(nextRedo(history), 'redo', 'nothingToRedo')}
                    tooltipAllowedWhenDisabled
                    onClick={redo}/>
            </ButtonGroup>
            : null}
    </Keybinding>

export const HistoryButtons = compose(
    _HistoryButtons,
    connect(mapStateToProps)
)

HistoryButtons.propTypes = {
    dialogOpen: PropTypes.bool
}

// Text fields keep the browser's own undo for what was typed. Other inputs, such as checkboxes, have none.
const isEditable = element =>
    !!element?.closest?.(EDITABLE)

const EDITABLE = [
    ...['text', 'search', 'email', 'url', 'tel', 'password', 'number'].map(type => `input[type="${type}" i]`),
    'input:not([type])',
    'textarea',
    '[contenteditable]:not([contenteditable="false" i])'
].join(', ')

const tooltip = (entry, key, emptyKey) =>
    entry
        ? <span className={styles.tooltip}>{msg(`process.recipeList.history.${key}`, {action: entry.label})}</span>
        : msg(`process.recipeList.history.${emptyKey}`)
