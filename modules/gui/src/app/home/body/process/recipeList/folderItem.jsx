import PropTypes from 'prop-types'
import {useContext} from 'react'

import {msg} from '~/translate'
import {CrudItem} from '~/widget/crudItem'
import {ListItem} from '~/widget/listItem'
import {PathTooltip} from '~/widget/pathTooltip'

import {DropTargetContext} from './dropTargetContext'
import {PATH_SEPARATOR} from './recipeListConstants'

export const folderDescription = ({folders, recipes}) =>
    [
        folders ? msg('process.folder.folderCount', {count: folders}) : null,
        msg('process.folder.description', {count: recipes})
    ].filter(part => part).join(' · ')

export const FolderItem = ({folder, counts, path, highlight, hovered, edit, selected, drag$, dragValue, onClick, onSelect, onEdit, onRemove}) => {
    const drag = useContext(DropTargetContext)
    const description = [path, folder.name].filter(part => part).join(PATH_SEPARATOR)
    return (
        <div data-drop-folder-id={folder.id}>
            <ListItem
                hovered={drag ? drag.target?.folderId === folder.id : hovered}
                drag$={drag$ || undefined}
                dragValue={dragValue}
                dragPointer='mouse'
                showDragHandle={false}
                dragCloneBesidePointer
                dragCancelOnEscape
                onClick={() => edit ? onSelect(folder.id) : onClick(folder)}>
                <CrudItem
                    singleLine
                    icon='folder-open'
                    iconSize='lg'
                    iconVariant='info'
                    // As tall as a recipe row, which has its type over its name: the list places every row by one
                    // row's height.
                    lines={2}
                    description={description}
                    // A drag passes over rows on its way, and a name popping up there would cover the target.
                    descriptionTooltip={drag ? undefined : <PathTooltip path={description}/>}
                    metadata={folderDescription(counts)}
                    highlight={highlight}
                    editTooltip={msg('process.folder.edit.tooltip')}
                    removeTooltip={msg('process.folder.remove.tooltip')}
                    // The list's dialog asks instead, naming everything that goes with the folder.
                    unsafeRemove
                    selectTooltip={msg('process.menu.selectRecipe.tooltip')}
                    selected={edit ? selected : undefined}
                    onEdit={!edit && onEdit ? () => onEdit(folder) : undefined}
                    onRemove={!edit && onRemove ? () => onRemove(folder) : undefined}
                    onSelect={edit ? () => onSelect(folder.id) : undefined}
                />
            </ListItem>
        </div>
    )
}

FolderItem.propTypes = {
    counts: PropTypes.object.isRequired,
    folder: PropTypes.object.isRequired,
    onClick: PropTypes.func.isRequired,
    drag$: PropTypes.object,
    dragValue: PropTypes.object,
    edit: PropTypes.bool,
    highlight: PropTypes.any,
    hovered: PropTypes.any,
    // Where the folder is, below the folder searched; empty outside a search.
    path: PropTypes.string,
    selected: PropTypes.bool,
    onEdit: PropTypes.func,
    onRemove: PropTypes.func,
    onSelect: PropTypes.func
}
