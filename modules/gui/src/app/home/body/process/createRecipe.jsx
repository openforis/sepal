import _ from 'lodash'
import memoizeOne from 'memoize-one'
import moment from 'moment'
import PropTypes from 'prop-types'
import React from 'react'

import {actionBuilder} from '~/action-builder'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {publishEvent} from '~/eventPublisher'
import {select} from '~/store'
import {simplifyString, splitString} from '~/string'
import {msg} from '~/translate'
import {Buttons} from '~/widget/buttons'
import {ButtonSelect} from '~/widget/buttonSelect'
import {CrudItem} from '~/widget/crudItem'
import {FastList} from '~/widget/fastList'
import {Layout} from '~/widget/layout'
import {ListItem} from '~/widget/listItem'
import {Panel} from '~/widget/panel/panel'
import {SearchBox} from '~/widget/searchBox'

import styles from './createRecipe.module.css'
import {filterRecipeTypes, IGNORE, nextTagFilter, noFilters, recipeTypeTags} from './createRecipeFilter'
import {getRecipeType} from './recipeTypeRegistry'

const mapStateToProps = state => {
    return {
        folderId: select('process.folderId'),
        panel: state.ui && state.ui.createRecipe,
        modal: state.ui && state.ui.modal
    }
}

export const showRecipeTypes = () =>
    actionBuilder('CREATE_RECIPE')
        .set('ui.createRecipe', 'SHOW_RECIPE_TYPES')
        .set('ui.modal', true)
        .dispatch()

export const closePanel = () =>
    actionBuilder('CREATE_RECIPE')
        .del('ui.createRecipe')
        .del('ui.modal')
        .dispatch()

const createRecipe = ({folderId, recipeId, type, tabPlaceholder}) => {
    publishEvent('create_recipe', {recipe_type: type})
    setTabType({folderId, recipeId, type, tabPlaceholder})
    closePanel()
}

const setTabType = ({folderId, recipeId, type, tabPlaceholder}) => {
    const placeholder = `${tabPlaceholder}_${moment().format('YYYY-MM-DD_HH-mm-ss')}`
    const recipe = {
        id: recipeId,
        folderId,
        type,
        title: select(['process.tabs', {id: recipeId}, 'title']),
        placeholder,
        ui: {unsaved: true}
    }
    return actionBuilder('SET_TAB_TYPE', {folderId, recipeId, type, tabPlaceholder})
        .merge(['process.tabs', {id: recipeId}], {folderId, placeholder, type})
        .merge(['process.loadedRecipes', recipeId], recipe)
        .dispatch()
}

const getHighlightMatcher = memoizeOne(
    filterValues => filterValues.length
        ? new RegExp(`(?:${filterValues.join('|')})`, 'i')
        : ''
)

class _CreateRecipe extends React.Component {
    constructor(props) {
        super(props)
        this.createRecipe = this.createRecipe.bind(this)
        this.renderRecipeType = this.renderRecipeType.bind(this)
        this.closePanel = this.closePanel.bind(this)
        this.showRecipeTypeInfo = this.showRecipeTypeInfo.bind(this)
        this.setTextFilter = this.setTextFilter.bind(this)
        this.setTagFilter = this.setTagFilter.bind(this)
        this.onAddSelected = this.onAddSelected.bind(this)
    }

    state = {
        selectedRecipeType: null,
        tags: [],
        ...noFilters()
    }

    render() {
        const {panel} = this.props
        return (
            <React.Fragment>
                {this.renderButton()}
                {panel ? this.renderPanel() : null}
            </React.Fragment>
        )
    }

    renderButton() {
        const {modal} = this.props
        return (
            <ButtonSelect
                look='add'
                icon='plus'
                shape='pill'
                label={msg('process.recipe.newRecipe.label')}
                keybinding='Ctrl+n'
                hPlacement='over'
                options={[
                    {value: 'recipe', icon: 'file-circle-plus', label: msg('process.recipe.newRecipe.label')},
                    {value: 'folder', icon: 'folder-plus', label: msg('process.folder.add')}
                ]}
                tooltip={msg('process.recipe.newRecipe.tooltip')}
                tooltipPlacement='left'
                tooltipDisabled={modal}
                onClick={showRecipeTypes}
                onSelect={this.onAddSelected}/>
        )
    }

    renderPanel() {
        const {selectedRecipeType} = this.state
        return (
            <Panel
                className={styles.panel}
                placement='modal'
                onBackdropClick={this.closePanel}>
                {selectedRecipeType
                    ? this.renderRecipeTypeInfo(selectedRecipeType)
                    : this.renderRecipeTypeList()}
            </Panel>
        )
    }

    renderRecipeTypeInfo(type) {
        const recipeType = getRecipeType(type)
        return (
            <React.Fragment>
                <Panel.Header
                    icon='book-open'
                    title={recipeType.name}>
                </Panel.Header>
                <Panel.Content>
                    {recipeType ? recipeType.details : null}
                </Panel.Content>
                <Panel.Buttons>
                    <Panel.Buttons.Main>
                        <Panel.Buttons.Close
                            keybinding={['Enter', 'Escape']}
                            onClick={this.closePanel}
                        />
                    </Panel.Buttons.Main>
                    <Panel.Buttons.Extra>
                        <Panel.Buttons.Back
                            onClick={this.showRecipeTypeInfo}
                        />
                    </Panel.Buttons.Extra>
                </Panel.Buttons>
            </React.Fragment>
        )
    }

    renderRecipeTypeList() {
        const {textFilterValues} = this.state
        const recipeTypes = this.getFilteredRecipeTypes()
        const itemKey = recipeType => `${recipeType.id}|${this.getHighlightMatcher()}`
        return (
            <React.Fragment>
                <Panel.Header
                    icon='book-open'
                    title={msg('process.recipe.newRecipe.title')}/>
                <Panel.Content scrollable={false}>
                    {this.renderHeader()}
                    <FastList
                        items={recipeTypes}
                        itemKey={itemKey}
                        itemRenderer={this.renderRecipeType}
                        spacing='tight'
                        overflow={50}
                        onEnter={this.createRecipe}
                    />
                </Panel.Content>
                <Panel.Buttons>
                    <Panel.Buttons.Main>
                        <Panel.Buttons.Close
                            keybinding={textFilterValues.length ? null : ['Enter', 'Escape']}
                            onClick={this.closePanel}
                        />
                    </Panel.Buttons.Main>
                </Panel.Buttons>
            </React.Fragment>
        )
    }

    renderHeader() {
        return (
            <Layout
                className={styles.header}
                type='horizontal'
                spacing='compact'>
                {this.renderSearch()}
                {this.renderTagsFilter()}
            </Layout>
        )
    }

    renderSearch() {
        return (
            <SearchBox
                placeholder={msg('process.recipe.newRecipe.search.placeholder')}
                debounce={0}
                typeToSearch
                onSearchValue={this.setTextFilter}
            />
        )
    }

    renderTagsFilter() {
        const {tags, tagFilter} = this.state

        const recipeOptions = tags.map(tag => ({
            label: msg(`process.recipe.newRecipe.tags.${tag}`),
            value: tag
        }))

        const options = [{
            label: msg('process.recipe.newRecipe.tags.ALL'),
            value: IGNORE
        }, ...recipeOptions]

        return (
            <Buttons
                chromeless
                layout='horizontal'
                spacing='tight'
                options={options}
                selected={tagFilter}
                onSelect={this.setTagFilter}
            />
        )
    }

    renderRecipeType(recipeType, hovered) {
        const {folderId, recipeId} = this.props
        return (
            <RecipeType
                key={recipeType.id}
                folderId={folderId}
                recipeId={recipeId}
                type={recipeType}
                onInfo={() => this.showRecipeTypeInfo(recipeType.id)}
                beta={recipeType.beta}
                highlight={this.getHighlightMatcher()}
                hovered={hovered}
            />
        )
    }

    onAddSelected({value}) {
        const {onCreateFolder} = this.props
        value === 'folder' ? onCreateFolder() : showRecipeTypes()
    }

    createRecipe(recipeType) {
        const {folderId, recipeId} = this.props
        createRecipe({folderId, recipeId, type: recipeType.id, tabPlaceholder: recipeType.labels.tabPlaceholder})
    }

    showRecipeTypeInfo(type) {
        this.setState({
            selectedRecipeType: type
        })
    }

    closePanel() {
        this.showRecipeTypeInfo()
        closePanel()
    }

    setTextFilter(textFilterValue) {
        const textFilterValues = splitString(simplifyString(textFilterValue))
        this.setState({textFilterValues})
    }

    setTagFilter(tagFilter) {
        this.setState(({tagFilter: prevTagFilter}) => ({
            tagFilter: nextTagFilter(tagFilter, prevTagFilter)
        }))
    }

    resetFilters() {
        this.setState(noFilters())
    }

    getFilteredRecipeTypes() {
        const {recipeTypes} = this.props
        const {textFilterValues, tagFilter} = this.state
        return filterRecipeTypes({recipeTypes, textFilterValues, tagFilter})
            .map(({id, labels, tags, beta}) => ({id, labels, tags, beta}))
    }

    getHighlightMatcher() {
        const {textFilterValues} = this.state
        return getHighlightMatcher(textFilterValues)
    }

    updateTags() {
        const {recipeTypes} = this.props
        this.setState({tags: recipeTypeTags(recipeTypes)})
    }

    componentDidMount() {
        this.updateTags()
    }

    componentDidUpdate({recipeTypes: prevRecipeTypes, panel: prevPanel}) {
        const {recipeTypes, panel} = this.props
        if (!_.isEqual(recipeTypes, prevRecipeTypes)) {
            this.updateTags()
        }
        // The component outlives the panel, so its filters have to be cleared explicitly.
        if (prevPanel && !panel) {
            this.resetFilters()
        }
    }
}

export const CreateRecipe = compose(
    _CreateRecipe,
    connect(mapStateToProps)
)

CreateRecipe.propTypes = {
    recipeId: PropTypes.string.isRequired,
    recipeTypes: PropTypes.array.isRequired,
    onCreateFolder: PropTypes.func.isRequired
}

class RecipeType extends React.Component {
    constructor(props) {
        super(props)
        this.createRecipe = this.createRecipe.bind(this)
    }
    
    render() {
        const {type: {id: recipeTypeId, labels: {name, creationDescription}, beta}, highlight, hovered} = this.props
        const title = beta
            ? <span>{name}<sup className={styles.beta}>Beta</sup></span>
            : name
        return (
            <ListItem
                key={recipeTypeId}
                hovered={hovered}
                onClick={this.createRecipe}>
                <CrudItem
                    className={styles.recipe}
                    title={title}
                    description={creationDescription}
                    highlight={highlight}
                />
            </ListItem>
        )
    }

    createRecipe() {
        const {folderId, recipeId, type: {id: recipeTypeId, labels: {tabPlaceholder}}} = this.props
        createRecipe({folderId, recipeId, type: recipeTypeId, tabPlaceholder})
    }
}
