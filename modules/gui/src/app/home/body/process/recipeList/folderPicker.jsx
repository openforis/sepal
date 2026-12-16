import PropTypes from 'prop-types'
import React from 'react'

import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {CrudItem} from '~/widget/crudItem'
import {FastList} from '~/widget/fastList'
import {Keybinding} from '~/widget/keybinding'
import {Layout} from '~/widget/layout'
import {ListItem} from '~/widget/listItem'
import {NoData} from '~/widget/noData'

import {Breadcrumb} from './breadcrumb'
import styles from './folderPicker.module.css'
import {at, childFolders, isSelfOrDescendant, parentFolderId} from './recipeTree'

// Up from the first folder takes the pointer off the list, so Enter chooses the open folder.
const leaveList = () => {}

export class FolderPicker extends React.Component {
    state = {folderId: at(this.props.folderId), keyboardStart: null}

    constructor(props) {
        super(props)
        this.renderOption = this.renderOption.bind(this)
        this.openParentFolder = this.openParentFolder.bind(this)
    }

    render() {
        return (
            <Layout type='vertical' spacing='tight' shrink>
                <Keybinding keymap={{ArrowLeft: this.openParentFolder}}/>
                {this.renderBreadcrumb()}
                {this.renderOptions()}
                {this.renderSelectButton()}
            </Layout>
        )
    }

    // A dialog around the picker may carry the action among its own buttons instead.
    renderSelectButton() {
        const {canSelect, onSelect} = this.props
        const {folderId} = this.state
        return onSelect
            ? (
                <Button
                    look='apply'
                    icon='check'
                    additionalClassName={styles.select}
                    label={msg('process.folder.selectHere')}
                    keybinding='Enter'
                    disabled={canSelect ? !canSelect(folderId) : false}
                    onClick={() => onSelect(folderId)}
                />
            )
            : null
    }

    renderBreadcrumb() {
        const {folders} = this.props
        const {folderId} = this.state
        return (
            <Breadcrumb
                folders={folders}
                folderId={folderId}
                onNavigate={folderId => this.open(folderId)}
            />
        )
    }

    // One box of one size, whatever the open folder holds, so walking the tree never moves the button under
    // the pointer. Rows as the recipe browser draws its folders.
    renderOptions() {
        const {keyboardStart} = this.state
        const options = this.getOptions()
        return (
            <div className={styles.options}>
                {options.length
                    ? (
                        <FastList
                            items={options}
                            itemKey={folder => folder.id}
                            itemRenderer={this.renderOption}
                            spacing='tight'
                            onEnter={folder => this.open(folder.id)}
                            onRight={folder => this.open(folder.id)}
                            onUpFromTop={leaveList}
                            startKeyboardAt={keyboardStart}
                        />
                    )
                    : <NoData message={msg('process.folder.none')}/>}
            </div>
        )
    }

    renderOption(folder, hovered) {
        return (
            <ListItem hovered={hovered} onClick={() => this.open(folder.id)}>
                <CrudItem
                    singleLine
                    icon='folder-open'
                    iconVariant='info'
                    description={folder.name}
                    descriptionTooltip={folder.name}
                />
            </ListItem>
        )
    }

    // The list starts on the folder left, so Right goes straight back in.
    openParentFolder() {
        const {folders} = this.props
        const {folderId} = this.state
        if (folderId) {
            this.open(parentFolderId(folders, folderId), {keyboardStart: folder => folder.id === folderId})
        }
    }

    open(folderId, {keyboardStart = null} = {}) {
        const {onNavigate} = this.props
        this.setState({folderId, keyboardStart})
        onNavigate && onNavigate(folderId)
    }

    // Nothing inside a folder being moved can be its own destination, so those never appear.
    getOptions() {
        const {folders, excludeFolderIds = []} = this.props
        const {folderId} = this.state
        return childFolders(folders, folderId)
            .filter(folder => !excludeFolderIds.some(excluded => isSelfOrDescendant(folders, folder.id, excluded)))
    }
}

FolderPicker.propTypes = {
    folders: PropTypes.array.isRequired,
    canSelect: PropTypes.func,
    excludeFolderIds: PropTypes.array,
    folderId: PropTypes.string,
    onNavigate: PropTypes.func,
    onSelect: PropTypes.func
}
