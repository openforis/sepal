import PropTypes from 'prop-types'
import React from 'react'

import {compose} from '~/compose'
import {connect} from '~/connect'
import {select} from '~/store'
import {CrudItem} from '~/widget/crudItem'
import {Layout} from '~/widget/layout'
import {ListItem} from '~/widget/listItem'

import {getRecipeType} from '../recipeTypeRegistry'
import {folderDescription} from './folderItem'
import {branchCounts, locationPath} from './recipeTree'

const mapStateToProps = () => ({
    folders: select('process.folders'),
    recipes: select('process.recipes')
})

class _RecipeListConfirm extends React.Component {
    render() {
        const {items} = this.props
        return (
            <Layout type='vertical' spacing='tight' shrink>
                {items.map(item => item.kind === 'folder'
                    ? this.renderFolder(item.folder)
                    : this.renderRecipe(item.recipe))}
            </Layout>
        )
    }

    // The whole branch, as all of it goes with the folder.
    renderFolder(folder) {
        const {folders, recipes} = this.props
        const counts = branchCounts(folders || [], recipes || [], folder.id)
        return (
            <ListItem key={folder.id}>
                <CrudItem
                    icon='folder-open'
                    iconSize='lg'
                    iconVariant='info'
                    description={folder.name}
                    metadata={folderDescription(counts)}
                    {...this.selection(folder.id)}
                />
            </ListItem>
        )
    }

    renderRecipe(recipe) {
        return (
            <ListItem key={recipe.id}>
                <CrudItem
                    title={this.getRecipeTypeName(recipe.type)}
                    description={this.getRecipePath(recipe)}
                    timestamp={recipe.updateTime}
                    {...this.selection(recipe.id)}
                />
            </ListItem>
        )
    }

    selection(id) {
        const {isSelected, onSelect} = this.props
        return {
            selected: isSelected ? isSelected(id) : undefined,
            onSelect: onSelect ? () => onSelect(id) : undefined
        }
    }

    // The whole path, because two folders of the same name can sit in different branches.
    getRecipePath(recipe) {
        const {folders} = this.props
        return locationPath(folders, recipe.folderId, recipe.name)
    }

    getRecipeTypeName(type) {
        const recipeType = getRecipeType(type)
        return recipeType && recipeType.labels.name
    }

}

export const RecipeListConfirm = compose(
    _RecipeListConfirm,
    connect(mapStateToProps)
)

RecipeListConfirm.propTypes = {
    items: PropTypes.array.isRequired,
    isSelected: PropTypes.func,
    onSelect: PropTypes.func
}
