import _ from 'lodash'
import memoizeOne from 'memoize-one'
import PropTypes from 'prop-types'
import React from 'react'
import {Subject} from 'rxjs'

import {actionBuilder} from '~/action-builder'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {select} from '~/store'
import {withSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {uuid} from '~/uuid'
import {isUnderOverlay} from '~/widget/blurDetector'
import {FastList} from '~/widget/fastList'
import {Keybinding} from '~/widget/keybinding'
import {Layout} from '~/widget/layout'
import {NoData} from '~/widget/noData'
import {CenteredProgress} from '~/widget/progress'
import {SearchBox} from '~/widget/searchBox'
import {SortButtons} from '~/widget/sortButtons'

import {CreateRecipe} from '../createRecipe'
import {getRecipeType, listRecipeTypes} from '../recipeTypeRegistry'
import {Breadcrumb} from './breadcrumb'
import {DropTargetContext} from './dropTargetContext'
import {createFolder, itemsToMove, moveItems, removeItems, renameFolder} from './folderActions'
import {FolderForm} from './folderForm'
import {FolderItem} from './folderItem'
import {folderLabel} from './folderLabel'
import {HistoryButtons} from './historyButtons'
import {ItemsConfirm} from './itemsConfirm'
import {dropTargetAt, watchRowDrags} from './listDrag'
import {RecipeItem} from './recipeItem'
import {
    asDragged, childFolders, folderCounts, folderNameKey, folderPathLabel, navigatorItems, nearestListedFolderId, parentFolderId, placedRecipes, ROOT, searchFolderId,
    searchHighlight, searchValues, topMostItems
} from './recipeTree'
import {SelectionButtons} from './selectionButtons'

const EMPTY_ARRAY = []

const getPlacedRecipes = memoizeOne(placedRecipes)

const mapStateToProps = () => ({
    folders: select('process.folders') ?? EMPTY_ARRAY,
    folderId: select('process.folderId'),
    recipes: getPlacedRecipes(select('process.folders'), select('process.recipes')),
    sortingOrder: select('process.sortingOrder') ?? 'updateTime',
    sortingDirection: select('process.sortingDirection') ?? -1,
    filterValue: select('process.filterValue'),
    filterValues: select('process.filterValues') ?? EMPTY_ARRAY,
    selectedIds: select('process.selectedIds') ?? EMPTY_ARRAY
})

const getHighlightMatcher = memoizeOne(searchHighlight)

const getItems = memoizeOne((folders, recipes, folderId, filterValues, sortingOrder, sortingDirection) =>
    navigatorItems({folders, recipes, folderId, filterValues, sortingOrder, sortingDirection})
)

class _RecipeList extends React.Component {
    drag$ = new Subject()
    searchInput = React.createRef()

    state = {
        edit: false,
        move: false,
        remove: null,
        editFolder: null,
        creatingFolder: false,
        preselectedIds: null,
        confirmedIds: null,
        navigationCount: 0,
        keyboardStart: null,
        dragging: false,
        dropTarget: null
    }

    constructor() {
        super()
        this.renderItem = this.renderItem.bind(this)
        this.toggleEdit = this.toggleEdit.bind(this)
        this.setFilter = this.setFilter.bind(this)
        this.toggleAll = this.toggleAll.bind(this)
        this.moveSelected = this.moveSelected.bind(this)
        this.removeSelected = this.removeSelected.bind(this)
        this.toggleConfirmed = this.toggleConfirmed.bind(this)
        this.setSorting = this.setSorting.bind(this)
        this.handleClick = this.handleClick.bind(this)
        this.openParentFolder = this.openParentFolder.bind(this)
        this.openFolderRow = this.openFolderRow.bind(this)
        this.enterRow = this.enterRow.bind(this)
        this.selectRow = this.selectRow.bind(this)
        this.isSearching = this.isSearching.bind(this)
    }

    render() {
        return this.isLoading()
            ? this.renderProgress()
            : this.renderList()
    }

    renderProgress() {
        return <CenteredProgress title={msg('process.recipe.loading')}/>
    }

    componentDidMount() {
        const {addSubscription} = this.props
        addSubscription(
            ...watchRowDrags(this.drag$, {
                targetAt: (dragged, coords) => dropTargetAt(this.props.folders, dragged, coords),
                onTarget: ({dragging, target}) => this.setState({dragging, dropTarget: target}),
                onDrop: ({dragged, folderId}) => moveItems([dragged], folderId)
            })
        )
        this.leaveUnlistedFolder(EMPTY_ARRAY)
    }

    componentDidUpdate({folders: previousFolders}) {
        const {folders} = this.props
        if (folders !== previousFolders) {
            this.leaveUnlistedFolder(previousFolders)
        }
    }

    // The folder this list stands in can leave the list, removed in another tab or hidden by an undo, also while
    // no list is mounted. A list left there would show nothing, refuse a new folder and put a new recipe at the
    // root. Folders not loaded yet are EMPTY_ARRAY, and their load checks again. A list that mounts has no earlier
    // folders to find an ancestor in, so it goes to the root.
    leaveUnlistedFolder(previousFolders) {
        const {folders, folderId} = this.props
        if (folderId && folders !== EMPTY_ARRAY) {
            const listedFolderId = nearestListedFolderId(previousFolders, folders, folderId)
            if (listedFolderId !== folderId) {
                this.navigateTo(listedFolderId)
            }
        }
    }

    folderLabel(folderId) {
        const {folders} = this.props
        return folderLabel(folders, folderId)
    }

    renderList() {
        const {edit, move, remove, editFolder, dragging, dropTarget, keyboardStart} = this.state
        const items = this.getItems()
        const highlightKey = this.getHighlightMatcher().toString()
        // FastList rows are pure and the derived items are referentially stable across a selection
        // change, so anything that alters how a row draws has to reach it through the key.
        const selectedIds = edit ? this.getFilteredSelectedIds() : EMPTY_ARRAY
        const itemKey = item => `${item.kind}|${item.id}|${edit}|${selectedIds.includes(item.id)}|${highlightKey}`
        return (
            // The drag reaches the rows through the context rather than through itemKey: a key change
            // makes a new row, and a new dragged row would end the drag it is in the middle of.
            <DropTargetContext.Provider value={dragging ? {target: dropTarget} : null}>
                <Layout type='vertical' spacing='compact'>
                    <Keybinding keymap={{ArrowLeft: this.openParentFolder}}/>
                    {edit ? <Keybinding disabled={this.isSearching} keymap={{Escape: this.toggleEdit}}/> : null}
                    {this.renderHeader1()}
                    {this.renderHeader2()}
                    {items.length
                        ? (
                            <FastList
                                items={items}
                                itemKey={itemKey}
                                itemRenderer={this.renderItem}
                                spacing='tight'
                                overflow={50}
                                onEnter={this.enterRow}
                                onRight={this.openFolderRow}
                                // Outside selection mode a space is typed into the search box.
                                onSpace={edit ? this.selectRow : undefined}
                                startKeyboardAt={keyboardStart}
                            />
                        )
                        : this.renderEmpty()}
                    {move && this.renderMoveConfirmation()}
                    {remove && this.renderRemoveConfirmation()}
                    {editFolder && this.renderFolderForm()}
                </Layout>
            </DropTargetContext.Provider>
        )
    }

    // An empty list is silent about why. Say whether nothing matched or the folder simply holds nothing.
    renderEmpty() {
        const {filterValue, filterValues} = this.props
        return (
            <NoData message={filterValues.length
                ? msg('process.recipeList.noMatch', {search: filterValue})
                : msg('process.recipeList.empty')}/>
        )
    }

    getItems() {
        const {folders, recipes, filterValues, sortingOrder, sortingDirection} = this.props
        return getItems(folders, recipes ?? EMPTY_ARRAY, this.searchFolderId(),
            filterValues, sortingOrder, sortingDirection)
    }

    searchFolderId() {
        const {folderId, filterValue} = this.props
        return searchFolderId(filterValue, folderId ?? ROOT)
    }

    renderHeader1() {
        const {recipeId} = this.props
        const {edit} = this.state
        return (
            <Layout type='horizontal' spacing='compact'>
                {this.renderSearch()}
                <CreateRecipe
                    recipeId={recipeId}
                    recipeTypes={listRecipeTypes()}
                    onCreateFolder={() => this.editFolder(
                        {id: uuid(), name: '', parentId: this.props.folderId ?? ROOT},
                        {creating: true}
                    )}
                />
                {edit ? null : <HistoryButtons/>}
                <Layout.Spacer/>
                {this.renderEditButtons()}
            </Layout>
        )
    }

    renderHeader2() {
        const {folders, folderId} = this.props
        return (
            <Layout type='horizontal-nowrap' spacing='compact'>
                <Breadcrumb
                    folders={folders}
                    folderId={folderId ?? ROOT}
                    onNavigate={folderId => this.navigateTo(folderId)}
                />
                <Layout type='horizontal' spacing='compact' alignment='right'>
                    {this.renderSortButtons()}
                </Layout>
            </Layout>
        )
    }

    // Whether the form creates or renames is settled when it opens. Deciding on apply from the folders shown
    // would create again a folder another tab removed meanwhile; its rename is refused as gone instead.
    editFolder(folder, {creating = false} = {}) {
        this.setState({editFolder: folder, creatingFolder: creating})
    }

    renderFolderForm() {
        const {folders} = this.props
        const {editFolder, creatingFolder} = this.state
        return (
            <FolderForm
                folder={editFolder}
                // A name is taken only beside the folder, as a file's is: the same name elsewhere is another place.
                folderNames={childFolders(folders, editFolder.parentId)
                    .filter(({id}) => id !== editFolder.id)
                    .map(({name}) => folderNameKey(name))}
                // The form leaves the placement alone, so the folder keeps the parent it was given.
                onApply={({name}) => {
                    if (creatingFolder) {
                        createFolder({...editFolder, name})
                    } else {
                        renameFolder(editFolder, name)
                    }
                    this.editFolder(null)
                }}
                onCancel={() => this.editFolder(null)}
            />
        )
    }

    // SearchBox seeds its value on mount only, so a navigation that clears the filter reaches the box
    // by remounting it. The key counts navigations rather than naming the folder, so navigating to the
    // folder you are already in still clears it.
    renderSearch() {
        const {filterValue} = this.props
        const {navigationCount, dragging} = this.state
        return (
            <SearchBox
                key={navigationCount}
                ref={this.searchInput}
                value={filterValue}
                placeholder={msg('process.recipeList.search.placeholder')}
                // A search draws new rows, and the dragged row going with them would leave its drag unfinished.
                typeToSearch={!dragging}
                onSearchValue={this.setFilter}
            />
        )
    }

    renderEditButtons() {
        const {folders, folderId} = this.props
        const {edit} = this.state
        return (
            <SelectionButtons
                edit={edit}
                disabled={!this.hasData()}
                allSelected={this.isAllSelected()}
                folders={folders}
                folderId={folderId}
                selectedItems={edit ? this.getFilteredSelectedItems().map(asDragged) : EMPTY_ARRAY}
                onToggleAll={this.toggleAll}
                onMoveTo={folderId => this.setMove({folderId, folderName: this.folderLabel(folderId)})}
                onRemove={() => this.setRemove(this.getFilteredSelectedIds())}
                onToggleEdit={this.toggleEdit}
            />
        )
    }

    // Escape clears a search before it leaves selection mode. Asked of the box when the key is pressed, as what was
    // just typed is searched for only after a pause.
    isSearching() {
        return !!this.searchInput.current?.value
    }

    toggleEdit() {
        this.setState(({edit}) => ({edit: !edit}))
        this.unselectAll()
    }

    // An action that used the selection leaves nothing to work on, so the mode it needed ends with it.
    leaveEdit() {
        this.setState({edit: false})
        this.unselectAll()
    }

    renderMoveConfirmation() {
        const {move: {folderId, folderName}} = this.state
        return (
            <ItemsConfirm
                action='move'
                folder={folderName}
                items={this.getFilteredPreselectedItems()}
                counted={itemsToMove(this.getConfirmedItems().map(asDragged), folderId)}
                isConfirmed={id => this.isConfirmed(id)}
                onToggle={this.toggleConfirmed}
                onConfirm={() => this.moveSelected(folderId)}
                onCancel={() => this.setMove(false)}
            />
        )
    }

    renderRemoveConfirmation() {
        return (
            <ItemsConfirm
                action='remove'
                items={this.state.remove}
                counted={this.getConfirmedItems()}
                isConfirmed={id => this.isConfirmed(id)}
                onToggle={this.toggleConfirmed}
                onConfirm={this.removeSelected}
                onCancel={() => this.setRemove(false)}
            />
        )
    }

    getHighlightMatcher() {
        const {filterValues} = this.props
        return getHighlightMatcher(filterValues)
    }

    getFilteredPreselectedItems() {
        const {preselectedIds} = this.state
        return this.getItems().filter(({id}) => preselectedIds.includes(id))
    }

    renderSortButtons() {
        const {sortingOrder, sortingDirection} = this.props
        return (
            <SortButtons
                labels={{
                    updateTime: msg('process.recipe.lastUpdate'),
                    name: msg('process.recipe.name'),
                }}
                sortingOrder={sortingOrder}
                sortingDirection={sortingDirection}
                onChange={this.setSorting}
            />
        )
    }

    renderItem(item, hovered) {
        const {folders, recipes, filterValues} = this.props
        const {edit} = this.state
        if (item.kind === 'folder') {
            return (
                <FolderItem
                    folder={item.folder}
                    path={filterValues.length ? folderPathLabel(folders, item.folder.parentId, this.searchFolderId()) : ''}
                    counts={folderCounts(folders, recipes, item.folder.id)}
                    highlight={this.getHighlightMatcher()}
                    hovered={hovered}
                    edit={edit}
                    drag$={edit ? undefined : this.drag$}
                    dragValue={asDragged(item)}
                    selected={this.isSelected(item.folder.id)}
                    onClick={folder => this.navigateTo(folder.id)}
                    onSelect={folderId => this.toggleOne(folderId)}
                    onEdit={folder => this.editFolder(folder)}
                    onRemove={folder => this.setRemove([folder.id])}
                />
            )
        } else {
            const {onDuplicate} = this.props
            return (
                <RecipeItem
                    recipe={item.recipe}
                    typeName={this.getRecipeTypeName(item.recipe.type)}
                    path={filterValues.length ? folderPathLabel(folders, item.recipe.folderId, this.searchFolderId()) : ''}
                    highlight={this.getHighlightMatcher()}
                    hovered={hovered}
                    edit={edit}
                    drag$={edit ? undefined : this.drag$}
                    dragValue={asDragged(item)}
                    selected={this.isSelected(item.recipe.id)}
                    onClick={recipe => this.handleClick(recipe)}
                    onSelect={recipeId => this.toggleOne(recipeId)}
                    onDuplicate={onDuplicate}
                    onRemove={id => this.setRemove([id])}
                />
            )
        }
    }

    handleClick(recipe) {
        const {onClick} = this.props
        onClick && onClick(recipe.id)
    }

    // As a click does, Enter selects the row in selection mode rather than opening it.
    enterRow(item) {
        const {edit} = this.state
        if (edit) {
            this.selectRow(item)
        } else if (item.kind === 'folder') {
            this.navigateTo(item.folder.id)
        } else {
            this.handleClick(item.recipe)
        }
    }

    selectRow(item) {
        this.toggleOne(item.id)
    }

    // The list starts on the folder left, so Right goes straight back in.
    openParentFolder() {
        const {folders, folderId} = this.props
        if (folderId && this.canNavigateByKey()) {
            this.navigateTo(parentFolderId(folders, folderId), {
                keyboardStart: item => item.kind === 'folder' && item.id === folderId
            })
        }
    }

    openFolderRow(item) {
        if (item.kind === 'folder' && this.canNavigateByKey()) {
            this.navigateTo(item.folder.id)
        }
    }

    // The arrow keys stay out of a selection, which a navigation clears, out of a drag, whose row a navigation
    // would remove, out of a search, which lists what it finds in every folder below this one, and out from under
    // an open popup, such as the New menu.
    canNavigateByKey() {
        const {filterValues} = this.props
        const {edit, dragging} = this.state
        return !edit && !dragging && !filterValues.length && !isUnderOverlay(this.searchInput.current)
    }

    // Navigating answers where you asked to go, so a search that took you here has done its job.
    navigateTo(folderId, {keyboardStart = null} = {}) {
        const builder = actionBuilder('NAVIGATE_TO_FOLDER', {folderId})
        folderId ? builder.set('process.folderId', folderId) : builder.del('process.folderId')
        builder
            .set('process.filterValue', '')
            .set('process.filterValues', [])
            .dispatch()
        this.setState(({navigationCount}) => ({navigationCount: navigationCount + 1, keyboardStart}))
        this.unselectAll()
    }

    setMove(move) {
        const filteredSelectedIds = this.getFilteredSelectedIds()
        if (move) {
            this.setState({move, preselectedIds: filteredSelectedIds, confirmedIds: filteredSelectedIds})
        } else {
            this.setState({move: false, preselectedIds: null, confirmedIds: null})
        }
    }
    
    // An item below a folder it lists goes with that folder, so the dialog names it only once, as the folder's.
    setRemove(ids) {
        if (ids) {
            const items = this.getItems().filter(({id}) => ids.includes(id))
            const confirmedIds = topMostItems(this.props.folders, items.map(asDragged)).map(({id}) => id)
            const remove = items.filter(({id}) => confirmedIds.includes(id))
            this.setState({remove, confirmedIds})
        } else {
            this.setState({remove: null, confirmedIds: null})
        }
    }

    getRecipeTypeName(type) {
        const recipeType = getRecipeType(type)
        return recipeType && recipeType.labels.name
    }

    isLoading() {
        const {recipes} = this.props
        return _.isUndefined(recipes)
    }

    hasData() {
        const {folders, recipes} = this.props
        return hasItems({folders, recipes})
    }

    setFilter(filterValue) {
        const filterValues = searchValues(filterValue)
        actionBuilder('SET_FILTER_VALUES', {filterValue, filterValues})
            .set(['process.filterValue'], filterValue)
            .set(['process.filterValues'], filterValues)
            .dispatch()
        this.setState({keyboardStart: null})
    }

    setSorting(sortingOrder, sortingDirection) {
        actionBuilder('SET_SORTING_ORDER', {sortingOrder, sortingDirection})
            .set(['process.sortingOrder'], sortingOrder)
            .set(['process.sortingDirection'], sortingDirection)
            .dispatch()
    }

    isSelected(recipeId) {
        const filteredSelectedIds = this.getFilteredSelectedIds()
        return recipeId
            ? filteredSelectedIds.includes(recipeId)
            : filteredSelectedIds.length
    }

    isAllSelected() {
        const filteredIds = this.getFilteredIds()
        return filteredIds.length > 0 && this.getFilteredSelectedIds().length === filteredIds.length
    }

    setSelectedIds(selectedIds) {
        const {selectedIds: prevSelectedIds} = this.props
        if (selectedIds.length !== prevSelectedIds.length || !_.isEqual(selectedIds, prevSelectedIds)) {
            actionBuilder('SET_SELECTED_IDS', {selectedIds})
                .set(['process.selectedIds'], selectedIds)
                .dispatch()
        }
    }

    isConfirmed(recipeId) {
        const {confirmedIds} = this.state
        return confirmedIds.includes(recipeId)
    }

    toggleConfirmed(recipeId) {
        const {confirmedIds: prevConfirmedIds} = this.state
        const confirmedIds = prevConfirmedIds.includes(recipeId)
            ? prevConfirmedIds.filter(currentRecipeId => currentRecipeId !== recipeId)
            : [...prevConfirmedIds, recipeId]
        this.setState({confirmedIds})
    }

    toggleOne(recipeId) {
        const {selectedIds: prevSelectedIds} = this.props
        const selectedIds = prevSelectedIds.includes(recipeId)
            ? prevSelectedIds.filter(currentRecipeId => currentRecipeId !== recipeId)
            : [...prevSelectedIds, recipeId]
        this.setSelectedIds(selectedIds)
    }

    toggleAll() {
        const {selectedIds: prevSelectedIds} = this.props
        const filteredIds = this.getFilteredIds()
        const selectedIds = this.isAllSelected()
            ? _.difference(prevSelectedIds, filteredIds)
            : _.union(prevSelectedIds, filteredIds)
        this.setSelectedIds(selectedIds)
    }

    unselectAll() {
        this.setSelectedIds([])
    }

    moveSelected(folderId) {
        moveItems(this.getConfirmedItems().map(asDragged), folderId)
        this.setMove(false)
        this.leaveEdit()
    }

    getConfirmedItems() {
        const {confirmedIds, remove} = this.state
        return (remove ?? this.getItems()).filter(({id}) => confirmedIds.includes(id))
    }

    removeSelected() {
        removeItems(this.getConfirmedItems().map(asDragged))
        this.setRemove(false)
        this.leaveEdit()
    }

    getFilteredIds() {
        return this.getItems().map(({id}) => id)
    }

    // The rows carry what an action needs: a folder to put back where it was, a recipe to move.
    getFilteredSelectedItems() {
        const selectedIds = this.getFilteredSelectedIds()
        return this.getItems().filter(({id}) => selectedIds.includes(id))
    }

    getFilteredSelectedIds() {
        const {selectedIds} = this.props
        const filteredSelectedIds = this.getFilteredIds().filter(id => selectedIds.includes(id))
        return filteredSelectedIds
    }

    static getDerivedStateFromProps({folders, recipes}) {
        if (!hasItems({folders, recipes})) {
            return {
                edit: false
            }
        }
        return {}
    }
}

export const RecipeList = compose(
    _RecipeList,
    connect(mapStateToProps),
    withSubscriptions()
)

RecipeList.propTypes = {
    recipeId: PropTypes.string,
    onClick: PropTypes.func,
    onDuplicate: PropTypes.func,
    onSelect: PropTypes.func
}

// Edit mode selects folders as well as recipes, so either is something to edit.
const hasItems = ({folders, recipes}) => !!(folders?.length || recipes?.length)
