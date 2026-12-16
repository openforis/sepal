import PropTypes from 'prop-types'
import React from 'react'
import {debounceTime, distinctUntilChanged, filter, merge, Subject} from 'rxjs'

import {asFunctionalComponent} from '~/classComponent'
import {compose} from '~/compose'
import {withSubscriptions} from '~/subscription'
import {isUnderOverlay} from '~/widget/blurDetector'
import {isEditable} from '~/widget/editable'
import {FloatingBox} from '~/widget/floatingBox'
import {Input} from '~/widget/input'
import {Keybinding} from '~/widget/keybinding'
import {ScrollableList} from '~/widget/list'
import {Shape} from '~/widget/shape'

import styles from './searchBox.module.css'

class _SearchBox extends React.Component {
    inputRef = this.props.forwardedRef || React.createRef()
    containerRef = React.createRef()
    listRef = React.createRef()

    search$ = new Subject()
    select$ = new Subject()
    showOptions$ = new Subject()

    state = {
        value: '',
        showOptions: true
    }

    constructor(props) {
        super(props)
        this.showOptions = this.showOptions.bind(this)
        this.hideOptions = this.hideOptions.bind(this)
        this.selectOption = this.selectOption.bind(this)
        this.clear = this.clear.bind(this)
        this.escape = this.escape.bind(this)
        this.arrowDown = this.arrowDown.bind(this)
        this.focus = this.focus.bind(this)
        this.typeCharacter = this.typeCharacter.bind(this)
        this.cannotErase = this.cannotErase.bind(this)
        this.eraseCharacter = this.eraseCharacter.bind(this)
        this.onChange = this.onChange.bind(this)
    }

    render() {
        const {placeholder, className, size, width, typeToSearch} = this.props
        const {value, showOptions} = this.state
        return (
            <Keybinding keymap={this.getKeymap()}>
                {typeToSearch ? <Keybinding disabled={this.cannotErase} keymap={{Backspace: this.eraseCharacter}}/> : null}
                <Shape
                    ref={this.containerRef}
                    shape='pill'
                    look='transparent'
                    size={size}
                    width={width}>
                    <Input
                        className={[styles.search, className].join(' ')}
                        type='search'
                        ref={this.inputRef}
                        value={value}
                        placeholder={placeholder}
                        autoFocus
                        border={false}
                        onFocus={this.showOptions}
                        onClick={this.showOptions}
                        onChange={this.onChange}
                    />
                </Shape>
                {showOptions ? this.renderOptions() : null}
            </Keybinding>
        )
    }

    getKeymap() {
        const {typeToSearch, onEscape} = this.props
        const keymap = {
            Escape: onEscape || this.escape,
            ArrowDown: this.arrowDown,
            'Ctrl+f': this.focus,
            'Meta+f': this.focus
        }
        return typeToSearch ? {...keymap, Character: this.typeCharacter} : keymap
    }

    // An empty box has nothing to clear, so the key takes the focus out of it and goes on to whatever else answers
    // to it, such as the Cancel of the dialog the box is in.
    escape() {
        const {value} = this.state
        if (!value) {
            this.inputRef.current?.blur()
            return false
        }
        this.clear()
    }

    // A box without options has nothing to open, so the key goes on, such as to the list below the box.
    arrowDown() {
        const {options} = this.props
        if (!options?.length) {
            return false
        }
        this.showOptions()
    }

    // The first character brings the focus, so the box itself takes the ones after it.
    typeCharacter({key}) {
        if (isUnderOverlay(this.inputRef.current)) {
            return false
        }
        const {value} = this.state
        this.focus()
        this.setValue(value + key)
    }

    // A binding stops the browser's own handling of a key it takes, so Backspace is taken only when no text field
    // has the focus, no popup holds the keys and the box has something to erase.
    cannotErase() {
        const {value} = this.state
        return !value || isEditable(document.activeElement) || isUnderOverlay(this.inputRef.current)
    }

    eraseCharacter() {
        const {value} = this.state
        this.focus()
        this.setValue([...value].slice(0, -1).join(''))
    }

    clear() {
        this.setValue('')
    }

    onChange(e) {
        this.setValue(e.target.value)
    }

    renderOptions() {
        const {autoHighlight, placement, options, optionsClassName, optionTooltipPlacement, onEscape} = this.props
        return options && options.length
            ? (
                <FloatingBox
                    element={this.containerRef.current}
                    vPlacement={placement}
                    hPlacement='over'
                    onBlur={this.hideOptions}>
                    <ScrollableList
                        air='more'
                        className={optionsClassName || styles.options}
                        options={options}
                        onSelect={this.selectOption}
                        onCancel={onEscape || this.hideOptions}
                        tooltipPlacement={optionTooltipPlacement}
                        autoHighlight={autoHighlight}
                        keyboard
                    />
                </FloatingBox>
            )
            : null
    }

    focus() {
        this.inputRef?.current?.focus()
    }

    showOptions() {
        this.showOptions$.next(true)
    }

    hideOptions() {
        this.showOptions$.next(false)
    }

    selectOption(option) {
        const {onSelect} = this.props
        onSelect && onSelect(option)
        this.hideOptions()
    }

    setValue(value) {
        this.setState({value})
        this.search$.next(value)
        this.showOptions()
    }

    componentDidMount() {
        const {value, onSearchValue, debounce, addSubscription} = this.props
        const {search$, showOptions$} = this
        this.setValue(value)

        const debouncedShowOptions$ = merge(
            showOptions$.pipe(
                filter(show => !show)
            ),
            showOptions$.pipe(
                debounceTime(250),
            )
        ).pipe(
            distinctUntilChanged()
        )

        const debouncedSearch$ = merge(
            search$.pipe(
                filter(value => !value) // skip debouncing when empty
            ),
            search$.pipe(
                debounceTime(debounce)
            )
        ).pipe(
            distinctUntilChanged()
        )

        addSubscription(
            debouncedShowOptions$.subscribe(
                showOptions => this.setState({showOptions})
            ),
            debouncedSearch$.subscribe(
                value => onSearchValue && onSearchValue(value)
            )
        )
    }
}

export const SearchBox = compose(
    _SearchBox,
    withSubscriptions(),
    asFunctionalComponent({
        autoHighlight: true,
        debounce: 250,
        value: ''
    })
)

SearchBox.propTypes = {
    autoHighlight: PropTypes.any,
    className: PropTypes.string,
    debounce: PropTypes.number,
    options: PropTypes.array,
    optionsClassName: PropTypes.string,
    optionTooltipPlacement: PropTypes.string,
    placeholder: PropTypes.string,
    placement: PropTypes.oneOf(['above', 'below']),
    shape: PropTypes.string,
    size: PropTypes.string,
    // Characters typed while no text field has the focus go into the box, and Backspace erases from it.
    typeToSearch: PropTypes.bool,
    value: PropTypes.string,
    width: PropTypes.any,
    onSearchValue: PropTypes.func,
    onEscape: PropTypes.func,
    onSelect: PropTypes.func
}
