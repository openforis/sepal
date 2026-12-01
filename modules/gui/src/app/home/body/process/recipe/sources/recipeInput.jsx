import _ from 'lodash'
import memoizeOne from 'memoize-one'
import PropTypes from 'prop-types'
import React from 'react'
import {map, Subject, switchMap, takeUntil} from 'rxjs'

import api from '~/apiRegistry'
import {openRecipeById$} from '~/app/home/body/process/recipe'
import {recipeAccess} from '~/app/home/body/process/recipeAccess'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {BreadcrumbLabel} from '~/app/home/body/process/recipeList/breadcrumb'
import {RecipeBrowser} from '~/app/home/body/process/recipeList/recipeBrowser'
import {
    folderPath, locationPath, placedFolderId, placedRecipes, searchTree, searchValues
} from '~/app/home/body/process/recipeList/recipeTree'
import {getRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {select} from '~/store'
import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {Form} from '~/widget/form'
import {Notifications} from '~/widget/notifications'

const RECENT_COUNT = 10
const EMPTY_ARRAY = []

const getPlacedRecipes = memoizeOne(placedRecipes)

// Each recipe where the recipe list shows it. Without folders, as when they failed to load, every path
// reads as the root.
const mapStateToProps = () => {
    return {
        recipes: getPlacedRecipes(select('process.folders'), select('process.recipes')),
        folders: select('process.folders') ?? EMPTY_ARRAY
    }
}

const mapRecipeToProps = recipe => {
    return ({
        folderId: placedFolderId(select('process.folders'), recipe.folderId)
    })
}

const asOption = recipe => ({value: recipe.id, label: recipe.name})

class _RecipeInput extends React.Component {
    state = {
        search: '',
        browsing: false
    }
    cancel$ = new Subject()

    shouldComponentUpdate() {
        return true
    }

    render() {
        const {
            stream, input, label, labelButtons, placeholder, tooltip, allowClear, autoFocus,
            busyMessage, errorMessage, warningMessage
        } = this.props
        const {browsing} = this.state
        return (
            <React.Fragment>
                <Form.Combo
                    windowed
                    input={input}
                    label={label || msg('widget.recipeInput.label')}
                    labelButtons={labelButtons}
                    placeholder={placeholder || msg('widget.recipeInput.placeholder')}
                    tooltip={tooltip}
                    options={this.getOptions()}
                    autoFocus={autoFocus}
                    allowClear={allowClear}
                    buttons={[this.renderBrowseButton(), this.renderOpenButton()]}
                    busyMessage={stream('LOAD_RECIPE').active || busyMessage}
                    errorMessage={errorMessage}
                    warningMessage={warningMessage}
                    onFilterChange={search => this.setState({search})}
                    onChange={option => this.select(option?.value)}
                />
                {browsing ? this.renderBrowser() : null}
            </React.Fragment>
        )
    }

    renderBrowseButton() {
        return (
            <Button
                key='browse'
                chromeless
                shape='none'
                air='none'
                icon='folder-open'
                tooltip={msg('widget.recipeInput.browse.tooltip')}
                tabIndex={-1}
                onClick={() => this.setState({browsing: true})}
            />
        )
    }

    renderOpenButton() {
        const {stream, input} = this.props
        return (
            <span key='open' onKeyDown={event => {
                if (['Enter', ' '].includes(event.key)) {
                    event.stopPropagation()
                }
            }}>
                <Button
                    chromeless
                    shape='none'
                    air='none'
                    size='small'
                    icon='arrow-up-right-from-square'
                    ariaLabel={msg('widget.recipeInput.open')}
                    tooltip={msg('widget.recipeInput.open')}
                    disabled={!input.value}
                    busy={stream('OPEN_RECIPE').active}
                    onClick={() => stream('OPEN_RECIPE', openRecipeById$(input.value), null,
                        error => Notifications.error({message: msg('widget.recipeInput.loadError'), error}))}
                />
            </span>
        )
    }

    renderBrowser() {
        const {folders, input} = this.props
        return (
            <RecipeBrowser
                folders={folders}
                recipes={this.acceptedRecipes()}
                folderId={this.browseFolderId()}
                onSelect={recipeId => {
                    this.setState({browsing: false})
                    input.set(recipeId)
                    this.select(recipeId)
                }}
                onCancel={() => this.setState({browsing: false})}
            />
        )
    }

    componentDidMount() {
        const {input} = this.props
        if (input.value) {
            this.loadRecipe(input.value)
        }
    }

    select(recipeId) {
        const {onChange} = this.props
        onChange && onChange(recipeId)
        this.loadRecipe(recipeId)
    }

    // A recipe cannot be an input to itself: the reference closes a cycle the moment it is made, and the
    // resolver rejects one. Identity is the recipe's id - a title is neither stable nor unique, and the
    // catalogue summary is a different object from the recipe being edited. What opts out is any selection
    // that does not become a dependency edge - see allowOwnRecipe.
    isOwnRecipe(recipeId) {
        const {recipeId: ownRecipeId, allowOwnRecipe} = this.props
        return !allowOwnRecipe && !!ownRecipeId && recipeId === ownRecipeId
    }

    // Every recipe the field accepts, wherever it is. Before anything is typed, what changed last comes first,
    // and the folders hold the rest, so no recipe is offered twice. A search offers what the recipe list's search
    // finds from the root. The Combo must not filter again: its own matcher keeps punctuation and wants every
    // word in one label, so it would drop a pasted path, a name typed without its underscore, or a recipe found
    // by one word in its name and another in its folder's.
    getOptions() {
        const {search} = this.state
        const filterValues = searchValues(search)
        const recipes = this.acceptedRecipes()
        const recent = filterValues.length ? [] : _.orderBy(recipes, 'updateTime', 'desc').slice(0, RECENT_COUNT)
        return [
            ...this.unofferedSelection(recipes, filterValues),
            ...(recent.length ? [{key: 'recent', label: msg('widget.recipeInput.recent'), options: recent.map(asOption)}] : []),
            ...this.folderGroups(this.found(recipes).filter(recipe => !recent.includes(recipe)))
        ].map(group => ({...group, filterOptions: false}))
    }

    found(recipes) {
        const {folders, recipes: listed} = this.props
        const {search} = this.state
        const foundIds = this.searchedIds(folders, listed, search)
        return foundIds ? recipes.filter(({id}) => foundIds.has(id)) : recipes
    }

    // The field redraws on every store change; the search runs again only when the lists or the search change.
    searchedIds = memoizeOne((folders, recipes, search) => {
        const filterValues = searchValues(search)
        return filterValues.length
            ? new Set(searchTree({folders, recipes, filterValues}).recipes.map(({id}) => id))
            : null
    })

    // Each under the path of the folder holding it, drawn by the breadcrumb's rule.
    folderGroups(recipes) {
        const {folders} = this.props
        const groups = _.groupBy(recipes, recipe => recipe.folderId || '')
        const headings = Object.keys(groups).map(id => ({
            id,
            label: locationPath(folders, id),
            names: folderPath(folders, id).map(({name}) => name.toLowerCase())
        }))
        return headings.sort(byFolderNames)
            .map(({id, label}) => ({
                // Prefixed so no id can be mistaken for the unfiled group's empty one, and identified by id
                // rather than by name: groups sharing a heading would otherwise be one group, and leaving
                // the view one belongs to would leave its heading behind.
                key: `folder:${id}`,
                label,
                render: () => <BreadcrumbLabel folders={folders} folderId={id}/>,
                options: groups[id].map(asOption)
            }))
    }

    // The selection made, offered or not, for a caller that keeps showing it - one no longer listed, or no longer
    // passing the filter, is still what the recipe holds. Why it is not offered is the caller's to say: a filter may
    // state an eligibility rule rather than a requirement, so nothing here calls it unsuitable. While a search is
    // typed, it is shown only if the search finds it, so never when it is not listed. `offered` is every accepted
    // recipe, not only the ones a search found: a recipe the search misses is still on offer.
    unofferedSelection(offered, filterValues) {
        const {input, keepSelection, recipes} = this.props
        if (!keepSelection || !input.value || offered.some(({id}) => id === input.value)) {
            return []
        }
        const listed = (recipes || []).find(({id}) => id === input.value)
        if (filterValues.length && !(listed && this.found([listed], filterValues).length)) {
            return []
        }
        return [{
            key: 'selection',
            label: msg('widget.recipeInput.selection'),
            options: [{value: input.value, label: listed?.name || msg('widget.recipeInput.unlisted')}]
        }]
    }

    // What the options and the browser offer alike: what the caller's filter accepts, and never the recipe itself.
    acceptedRecipes() {
        const {recipes, filter} = this.props
        return recipes
            .filter(recipe => !this.isOwnRecipe(recipe.id))
            .filter(recipe => {
                const recipeType = getRecipeType(recipe.type)
                return filter && recipeType ? filter(recipeType, recipe) : true
            })
    }

    // Where the selected recipe is, or else where the recipe being edited is.
    browseFolderId() {
        const {folderId, input, recipes} = this.props
        const selected = recipes.find(({id}) => id === input.value)
        return selected ? selected.folderId : folderId
    }

    // A recipe saved before this rule can still name itself. The value is left exactly as it was saved -
    // rewriting a model the user has not touched is not this component's to do - so the form is told the
    // field is invalid instead. Refusing to load is not enough on its own: a field validated only for being
    // non-blank, as several of these are, would go on satisfying Apply with a reference nothing can
    // resolve. Choosing another recipe clears it, because setting a value clears that field's errors.
    loadRecipe(recipeId) {
        const {input, stream, onError, onLoading, onRecipeLoaded, onBandsLoaded} = this.props
        // Whatever a previous selection had in flight can no longer be about what is selected now.
        this.cancel$.next()
        if (!recipeId) {
            return
        }
        // Validation is not acquisition: a saved self-reference is refused whether or not anything is read.
        if (this.isOwnRecipe(recipeId)) {
            input.setInvalid(msg('widget.recipeInput.ownRecipe.invalid'))
            onError && onError(new Error(`Recipe ${recipeId} cannot be an input to itself`))
            return
        }
        // What is read is what a consumer asked to be given. A caller that only needs to know what was
        // selected reads nothing, and one that never asks for bands never reaches Earth Engine.
        if (!onRecipeLoaded && !onBandsLoaded) {
            return
        }
        onLoading && onLoading(recipeId)
        stream('LOAD_RECIPE',
            this.result$(recipeId).pipe(takeUntil(this.cancel$)),
            ({recipe, bandNames}) => {
                const type = getRecipeType(recipe.type)
                onRecipeLoaded && onRecipeLoaded({recipe, type})
                onBandsLoaded && onBandsLoaded({recipe, type, bandNames})
            },
            error => onError && onError(error)
        )
    }

    // One record read, whichever results were asked for.
    result$(recipeId) {
        const {onBandsLoaded, loadRecipe$} = this.props
        const record$ = loadRecipe$(recipeId)
        return onBandsLoaded
            ? record$.pipe(switchMap(recipe =>
                api.gee.bands$({recipe}).pipe(map(bandNames => ({recipe, bandNames})))))
            : record$.pipe(map(recipe => ({recipe})))
    }
}

export const RecipeInput = compose(
    _RecipeInput,
    connect(mapStateToProps),
    withRecipe(mapRecipeToProps),
    recipeAccess(),
)

RecipeInput.propTypes = {
    input: PropTypes.object.isRequired,
    // For the selections that do NOT become a dependency edge, where naming this recipe closes no cycle:
    // a Map Layers layer, which displays a recipe rather than consuming one, and the training-data
    // samplers, which read the selected recipe once and persist the points (the recipe definitions leave
    // their `recipeIdToSample` out of directSources for exactly that reason). Never set it on an input
    // execution resolves.
    allowOwnRecipe: PropTypes.bool,
    allowClear: PropTypes.bool,
    busyMessage: PropTypes.any,
    errorMessage: PropTypes.any,
    filter: PropTypes.func,
    // Keep showing the selection when it is not offered, for a caller that says what is wrong with it.
    keepSelection: PropTypes.bool,
    label: PropTypes.any,
    labelButtons: PropTypes.any,
    placeholder: PropTypes.string,
    tooltip: PropTypes.any,
    warningMessage: PropTypes.any,
    // What a consumer asks to be given decides what is read. Neither reads nothing; both share one record
    // read, and only onBandsLoaded reaches Earth Engine.
    onBandsLoaded: PropTypes.func,
    onChange: PropTypes.func,
    onError: PropTypes.func,
    onLoading: PropTypes.func,
    onRecipeLoaded: PropTypes.func,
}

// Folder by folder, so a folder's subfolders come right after it, before a sibling whose name only starts the same
// way. Headings of one path keep the order of their ids.
const byFolderNames = (a, b) => {
    const depth = Math.min(a.names.length, b.names.length)
    for (let index = 0; index < depth; index++) {
        if (a.names[index] !== b.names[index]) {
            return a.names[index] < b.names[index] ? -1 : 1
        }
    }
    return a.names.length - b.names.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
