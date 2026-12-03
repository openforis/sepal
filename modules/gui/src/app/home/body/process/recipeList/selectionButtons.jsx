import PropTypes from 'prop-types'

import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {ButtonGroup} from '~/widget/buttonGroup'
import {ButtonPopup} from '~/widget/buttonPopup'
import {CheckButton} from '~/widget/checkButton'

import {itemsToMove} from './folderActions'
import {FolderPicker} from './folderPicker'
import styles from './selectionButtons.module.css'

export const SelectionButtons = ({
    edit, disabled, allSelected, folders, folderId, selectedItems, onToggleAll, onMoveTo, onRemove, onToggleEdit
}) =>
    <ButtonGroup spacing='none'>
        {edit && (
            <CheckButton
                shape='pill'
                label={msg('process.recipeList.selectAll.label')}
                checked={allSelected}
                tooltip={msg(allSelected ? 'process.recipeList.selectAll.tooltip.deselect' : 'process.recipeList.selectAll.tooltip.select')}
                onToggle={onToggleAll}/>
        )}
        {edit && (
            <ButtonPopup
                shape='pill'
                icon='shuffle'
                label={msg('process.recipe.move.label')}
                vPlacement='below'
                hPlacement='over-right'
                disabled={!selectedItems.length}
                tooltip={msg('process.recipeList.move.tooltip')}>
                {onBlur => (
                    <div className={styles.movePicker}>
                        <FolderPicker
                            folders={folders}
                            folderId={folderId}
                            excludeFolderIds={selectedItems.filter(({kind}) => kind === 'folder').map(({id}) => id)}
                            canSelect={target => itemsToMove(selectedItems, target).length > 0}
                            onSelect={target => {
                                onMoveTo(target)
                                onBlur()
                            }}
                        />
                    </div>
                )}
            </ButtonPopup>
        )}
        {edit && (
            <Button
                shape='pill'
                icon='trash'
                label={msg('process.recipe.remove.label')}
                tooltip={msg('process.recipeList.remove.tooltip')}
                disabled={!selectedItems.length}
                onClick={onRemove}
            />
        )}
        <Button
            look={edit ? 'apply' : 'default'}
            icon={edit ? 'xmark' : 'check'}
            label={msg('process.recipeList.selecting.label')}
            shape='pill'
            keybinding={edit ? 'Escape' : ''}
            disabled={disabled}
            onClick={onToggleEdit}
        />
    </ButtonGroup>

SelectionButtons.propTypes = {
    folders: PropTypes.array.isRequired,
    // The selected items the list shows, as a drag carries them: {kind, id, folderId}.
    selectedItems: PropTypes.array.isRequired,
    onMoveTo: PropTypes.func.isRequired,
    onRemove: PropTypes.func.isRequired,
    onToggleAll: PropTypes.func.isRequired,
    onToggleEdit: PropTypes.func.isRequired,
    allSelected: PropTypes.bool,
    disabled: PropTypes.bool,
    edit: PropTypes.bool,
    folderId: PropTypes.string
}
