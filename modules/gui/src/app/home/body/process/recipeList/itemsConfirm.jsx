import PropTypes from 'prop-types'

import {msg} from '~/translate'
import {Confirm} from '~/widget/confirm'

import {RecipeListConfirm} from './recipeListConfirm'

// `counted` are the items the action would take, which the question counts by kind.
export const ItemsConfirm = ({action, folder, items, counted, isConfirmed, onToggle, onConfirm, onCancel}) =>
    <Confirm
        title={msg(action === 'move' ? 'process.recipe.move.label' : 'process.recipe.remove.label')}
        message={action === 'move'
            ? msg('process.recipeList.move.confirm', {...itemCounts(counted), folder})
            : msg('process.recipeList.remove.confirm', itemCounts(counted))}
        disabled={!counted.length}
        onConfirm={onConfirm}
        onCancel={onCancel}>
        <RecipeListConfirm
            items={items}
            isSelected={isConfirmed}
            onSelect={onToggle}
        />
    </Confirm>

ItemsConfirm.propTypes = {
    action: PropTypes.oneOf(['move', 'remove']).isRequired,
    counted: PropTypes.array.isRequired,
    isConfirmed: PropTypes.func.isRequired,
    items: PropTypes.array.isRequired,
    onCancel: PropTypes.func.isRequired,
    onConfirm: PropTypes.func.isRequired,
    onToggle: PropTypes.func.isRequired,
    // Where a move goes, as a message names it.
    folder: PropTypes.string
}

// The kinds match the select branches of both questions.
const itemCounts = items => {
    const folders = items.filter(({kind}) => kind === 'folder').length
    const recipes = items.length - folders
    const kind = folders && recipes ? 'mixed' : (folders ? 'folder' : 'recipe')
    return {kind, recipes, folders}
}
