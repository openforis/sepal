import {describe, expect, it, vi} from 'vitest'

// The presentation toggle offers Palette, Legend or Values for the visualization currently being shown. When
// nothing is being shown - no selection, or one the current options no longer contain - there is nothing for it
// to toggle, and leaving it on screen advertises a control over a layer that does not exist.
//
// The question is answered by `selectedOption`, the resolved option the combo already uses for its value and for
// the edit and remove controls, not by the raw `selectedVisParams`: a stale selection is a non-null visParams
// that resolves to nothing, and that is exactly the case this must catch.
//
// `compose` is mocked to the identity so the exported component is the class itself. Nothing renders: `render()`
// returns a plain element and the assertions read its props.

vi.mock('~/compose', () => ({
    compose: Component => Component,
    composeHoC: () => Component => Component
}))

vi.mock('~/translate', () => ({
    msg: key => (Array.isArray(key) ? key.join('.') : key)
}))

const {VisualizationSelector} = await import('./visualizationSelector')
const {PresentationToggle} = await import('./presentationToggle')

const PRESET = {bands: ['ndvi'], type: 'continuous'}
const USER_DEFINED = {id: 'u1', bands: ['evi'], type: 'continuous', userDefined: true}

const SCALAR = {dataType: {arrayDimensions: 0}}

const presetOptions = [{
    label: 'Presets',
    options: [{value: 'ndvi', label: 'ndvi', visParams: PRESET}]
}]

const comboOf = ({selectedVisParams, userDefinedVisualizations = [USER_DEFINED]} = {}) =>
    new VisualizationSelector({
        source: {id: 'this-recipe'},
        recipe: {id: 'recipe-1'},
        userDefinedVisualizations,
        presetOptions,
        availableBands: {ndvi: SCALAR, evi: SCALAR},
        selectedVisParams
    }).render()

const hasPresentationToggle = combo =>
    (combo.props.buttons || []).some(({type}) => type === PresentationToggle)

const labelButton = (combo, key) => combo.props.labelButtons.find(button => button.key === key)

describe('the presentation toggle', () => {
    it('is absent while nothing is selected', () => {
        expect(hasPresentationToggle(comboOf())).toBe(false)
    })

    it('is absent for a selection the current options no longer contain', () => {
        expect(hasPresentationToggle(comboOf({selectedVisParams: {bands: ['gone']}}))).toBe(false)
    })

    it('is absent for a user-defined selection that has been filtered out', () => {
        expect(hasPresentationToggle(comboOf({
            selectedVisParams: USER_DEFINED,
            userDefinedVisualizations: []
        }))).toBe(false)
    })

    it('is present for a selected preset', () => {
        expect(hasPresentationToggle(comboOf({selectedVisParams: PRESET}))).toBe(true)
    })

    it('is present for a selected user-defined visualization', () => {
        expect(hasPresentationToggle(comboOf({selectedVisParams: USER_DEFINED}))).toBe(true)
    })
})

describe('the add, edit and remove controls', () => {
    it('disables editing and removing while nothing is selected', () => {
        const combo = comboOf()
        expect(labelButton(combo, 'edit').props.disabled).toBe(true)
        expect(labelButton(combo, 'remove').props.disabled).toBe(true)
    })

    // A preset cannot be edited in place, only cloned into a user style - so removing it is meaningless.
    it('offers a preset selection as a clone, without a remove', () => {
        const combo = comboOf({selectedVisParams: PRESET})
        expect(labelButton(combo, 'edit').props.disabled).toBe(false)
        expect(labelButton(combo, 'remove').props.disabled).toBe(true)
    })

    it('offers a user-defined selection as an edit, with a remove', () => {
        const combo = comboOf({selectedVisParams: USER_DEFINED})
        expect(labelButton(combo, 'edit').props.disabled).toBe(false)
        expect(labelButton(combo, 'remove').props.disabled).toBe(false)
    })
})

// A layer showing ANOTHER recipe offers that recipe's styles alongside its own presets. They are read from
// the source, never copied here, so the consumer can choose one or clone it but neither edit nor delete it.
//
// Everything below goes through the rendered combo - its options, its value and its controls - because that
// is what a user acts on, and because whether a style can be edited is decided while resolving a selection.

const SOURCE_STYLE = {id: 'v-ratio', bands: ['ratio'], type: 'continuous', userDefined: true}
const LOCAL_STYLE = {id: 'v-local', bands: ['VV'], type: 'continuous', userDefined: true}
const SOURCE_PRESET = {id: 'p-vvvh', bands: ['VV', 'VH'], type: 'rgb'}

const bandMath = (own = [SOURCE_STYLE]) => ({
    id: 'band-math-1',
    type: 'BAND_MATH',
    layers: {userDefinedVisualizations: {'this-recipe': own}}
})

// The bands the layer's read holds: those its styles name, all scalar.
const DESCRIBED_BANDS = {ratio: SCALAR, VV: SCALAR, VH: SCALAR}

const inheritingProps = ({
    sourceRecipe = bandMath(),
    userDefinedVisualizations = [],
    availableBands = DESCRIBED_BANDS,
    selectedVisParams
} = {}) => ({
    source: {id: 'band-math-1', sourceConfig: {recipeId: 'band-math-1'}},
    recipe: {id: 'masking-1', type: 'MASKING'},
    recipeId: 'masking-1',
    sourceRecipe,
    userDefinedVisualizations,
    presetOptions: [{label: 'presets', options: [{value: 'p-vvvh', label: 'VV, VH', visParams: SOURCE_PRESET}]}],
    availableBands,
    selectedVisParams
})

const inheriting = props => new VisualizationSelector(inheritingProps(props))

const renderedGroups = combo => combo.props.options
    .map(({label, options}) => [label, options.map(({value}) => value)])

const INHERITED = 'map.visualizationSelector.inherited.label'
const OWN = 'map.visualizationSelector.userDefined.label'

const groupNamed = (combo, label) => combo.props.options.find(group => group.label === label)

describe('a layer showing another recipe', () => {
    it('offers the styles that recipe owns for its output', () => {
        expect(renderedGroups(inheriting().render())).toContainEqual([INHERITED, ['v-ratio']])
    })

    it('keeps the presets its type derives', () => {
        expect(renderedGroups(inheriting().render())).toContainEqual(['presets', ['p-vvvh']])
    })

    it('leaves the consumer\'s own styles in their own group', () => {
        const combo = inheriting({userDefinedVisualizations: [LOCAL_STYLE]}).render()

        expect(groupNamed(combo, OWN).options.map(({value}) => value)).toEqual(['v-local'])
    })

    // Choosing one is fine; editing or deleting it is not this recipe's to do.
    it('offers a chosen inherited style as a clone, with removal disabled', () => {
        const combo = inheriting({selectedVisParams: {...SOURCE_STYLE, userDefined: undefined}}).render()

        expect(combo.props.value).toBe('v-ratio')
        expect(labelButton(combo, 'edit').props.icon).toBe('clone')
        expect(labelButton(combo, 'remove').props.disabled).toBe(true)
    })

    it('offers a chosen local style as an edit, with removal available', () => {
        const combo = inheriting({
            userDefinedVisualizations: [LOCAL_STYLE],
            selectedVisParams: LOCAL_STYLE
        }).render()

        expect(labelButton(combo, 'edit').props.icon).toBe('edit')
        expect(labelButton(combo, 'remove').props.disabled).toBe(false)
    })
})

// Two styles can describe the same bands, and a selection names one of them in particular.
describe('two styles over the same bands', () => {
    const RED = {id: 'v-red', bands: ['ndvi'], type: 'continuous', palette: ['#100', '#200']}
    const ALSO_RED = {id: 'v-red-2', bands: ['ndvi'], type: 'continuous', palette: ['#300', '#400']}

    it('keeps the selected one selected, rather than the first over those bands', () => {
        const combo = new VisualizationSelector({
            source: {id: 'this-recipe'},
            recipe: {id: 'recipe-1'},
            userDefinedVisualizations: [],
            presetOptions: [{label: 'Presets', options: [RED, ALSO_RED].map(visParams => ({value: visParams.id, label: 'ndvi', visParams}))}],
            availableBands: {ndvi: SCALAR},
            selectedVisParams: ALSO_RED
        }).render()

        expect(combo.props.value).toBe(ALSO_RED.id)
    })
})

// Nothing is copied here, so what the source says now is what is offered. The style is deleted upstream
// after the layer has already been rendered with it.
describe('a style deleted on the source after the layer was rendered', () => {
    it('stops being offered', () => {
        const selector = inheriting()
        expect(renderedGroups(selector.render())).toContainEqual([INHERITED, ['v-ratio']])

        selector.props = inheritingProps({sourceRecipe: bandMath([])})

        expect(renderedGroups(selector.render()).some(([label]) => label === INHERITED)).toBe(false)
    })

    it('leaves a selection naming it resolving to nothing, rather than to something else', () => {
        const selector = inheriting({selectedVisParams: {...SOURCE_STYLE, userDefined: undefined}})
        selector.render()

        selector.props = inheritingProps({
            sourceRecipe: bandMath([]),
            selectedVisParams: {...SOURCE_STYLE, userDefined: undefined}
        })

        expect(selector.render().props.value).toBeUndefined()
    })
})

// The renderer rejects a style over a band that is gone, and one over an array band has no single value per
// pixel to colour. Offering either puts a choice in the list the map cannot honour.
describe('a style the renderer could not draw', () => {
    const ARRAY_BANDS = {ratio: {dataType: {arrayDimensions: 1}}, VV: SCALAR, VH: SCALAR}

    it('is withheld when its band is missing, whoever owns it', () => {
        const combo = inheriting({
            userDefinedVisualizations: [{id: 'v-gone', bands: ['absent'], userDefined: true}],
            availableBands: {VV: SCALAR, VH: SCALAR}
        }).render()

        expect(renderedGroups(combo).some(([label]) => label === INHERITED)).toBe(false)
        expect(groupNamed(combo, OWN).options).toEqual([])
    })

    it('is withheld from the presets its type derives, as from the styles of any owner', () => {
        const combo = inheriting({availableBands: {ratio: SCALAR}}).render()

        expect(groupNamed(combo, 'presets').options).toEqual([])
    })

    it('is withheld without being taken off the source', () => {
        const sourceRecipe = bandMath()
        inheriting({sourceRecipe, availableBands: ARRAY_BANDS}).render()

        expect(sourceRecipe.layers.userDefinedVisualizations['this-recipe']).toEqual([SOURCE_STYLE])
    })

    it('is withheld when the layer gives no band answer at all', () => {
        const combo = new VisualizationSelector({...inheritingProps(), availableBands: undefined}).render()

        expect(renderedGroups(combo).some(([label]) => label === INHERITED)).toBe(false)
    })
})

// The editor asks nothing about bands itself. It opens on what this layer's answer holds and the arguments naming
// the product the layer shows, captured together - so it can only open once those bands are known.
describe('opening the visualization editor', () => {
    const COUNT_LAYER = {visualizationType: 'COUNT', visParams: {id: 'v-count', bands: ['count']}}

    const editing = ({availableBands, areaLayerConfig = COUNT_LAYER, selectedVisParams, userDefinedVisualizations = []}) => {
        const activated = []
        const selector = new VisualizationSelector({
            ...inheritingProps({userDefinedVisualizations}),
            availableBands,
            recipe: RECIPE,
            areaLayerConfig,
            selectedVisParams,
            activator: {activatables: {
                visParams: {activate: props => activated.push(props)},
                mapAreaMenu: {deactivate: () => {}}
            }}
        })
        const {labelButtons} = selector.render().props
        const addButton = labelButtons.find(({key}) => key === 'add')
        const editButton = labelButtons.find(({key}) => key === 'edit')
        return {addButton, editButton, activated}
    }

    const RECIPE = {id: 'ccdc-1', type: 'CCDC'}

    it('captures the recipe, the bands this layer\u2019s answer holds and the product it shows', () => {
        const {addButton, activated} = editing({availableBands: {count: SCALAR}})

        addButton.props.onClick()

        expect(activated).toEqual([{
            recipe: RECIPE,
            imageLayerSourceId: 'band-math-1',
            bands: ['count'],
            productArgs: {visualizationType: 'COUNT'}
        }])
    })

    it('edits a style the user defined as it is, and clones any other under an identity of its own', () => {
        const bands = DESCRIBED_BANDS
        const edit = editing({availableBands: bands, selectedVisParams: LOCAL_STYLE, userDefinedVisualizations: [LOCAL_STYLE]})
        const clone = editing({availableBands: bands, selectedVisParams: SOURCE_PRESET})

        edit.editButton.props.onClick()
        clone.editButton.props.onClick()

        expect(edit.activated[0].visParams).toEqual(LOCAL_STYLE)
        expect(clone.activated[0].visParams).toMatchObject({...SOURCE_PRESET, id: expect.any(String)})
        expect(clone.activated[0].visParams.id).not.toBe(SOURCE_PRESET.id)
        expect(clone.activated[0]).toMatchObject({imageLayerSourceId: 'band-math-1', bands: ['ratio', 'VV', 'VH']})
    })

    it.each([undefined, null, {}])('cannot be opened while no band is known (%j)', availableBands => {
        const {addButton} = editing({availableBands})

        expect(addButton.props.disabled).toBe(true)
    })

    it('opens with its scalar bands in output order, excluding arrays and bands of unknown dimensionality', () => {
        const {addButton, activated} = editing({availableBands: {
            coefs: {dataType: {arrayDimensions: 2}},
            value: {dataType: {arrayDimensions: 0}},
            start: {dataType: {arrayDimensions: 1}},
            unknown: {},
            other: {dataType: {arrayDimensions: 0}}
        }})

        addButton.props.onClick()

        expect(activated[0].bands).toEqual(['value', 'other'])
    })

    it('cannot be opened when every band is array-valued', () => {
        const {addButton} = editing({availableBands: {
            coefs: {dataType: {arrayDimensions: 2}},
            start: {dataType: {arrayDimensions: 1}}
        }})

        expect(addButton.props.disabled).toBe(true)
    })
})

// Copies made by earlier versions carry the identity of the style they were copied from. Offered in both
// groups, one value appears twice and whichever resolves first decides whether it can be edited.
describe('a local copy sharing an upstream identity', () => {
    const copied = {...SOURCE_STYLE}

    it('is offered once, as the local style it is', () => {
        const combo = inheriting({userDefinedVisualizations: [copied]}).render()

        expect(groupNamed(combo, OWN).options.map(({value}) => value)).toEqual(['v-ratio'])
        expect(renderedGroups(combo).some(([label]) => label === INHERITED)).toBe(false)
    })

    it('resolves a selection naming it to the local style, which can be edited', () => {
        const combo = inheriting({
            userDefinedVisualizations: [copied],
            selectedVisParams: copied
        }).render()

        expect(combo.props.value).toBe('v-ratio')
        expect(labelButton(combo, 'edit').props.icon).toBe('edit')
        expect(labelButton(combo, 'remove').props.disabled).toBe(false)
    })

    it('leaves the source\'s other styles inherited', () => {
        const other = {id: 'v-other', bands: ['ratio'], type: 'continuous', userDefined: true}
        const combo = inheriting({
            sourceRecipe: bandMath([SOURCE_STYLE, other]),
            userDefinedVisualizations: [copied]
        }).render()

        expect(groupNamed(combo, INHERITED).options.map(({value}) => value)).toEqual(['v-other'])
    })
})

// On a recipe's own layer its styles are already the editable ones. Offering them again as inherited would
// show each twice, once editable and once not.
describe('a layer showing the recipe it belongs to', () => {
    it('offers no inherited styles', () => {
        const combo = new VisualizationSelector({
            source: {id: 'this-recipe', sourceConfig: {recipeId: 'masking-1'}},
            recipe: {id: 'masking-1', type: 'MASKING'},
            recipeId: 'masking-1',
            sourceRecipe: {id: 'masking-1', layers: {userDefinedVisualizations: {'this-recipe': [LOCAL_STYLE]}}},
            userDefinedVisualizations: [LOCAL_STYLE],
            presetOptions: [],
            availableBands: DESCRIBED_BANDS
        }).render()

        expect(renderedGroups(combo)).toEqual([[OWN, ['v-local']]])
    })
})

describe('a layer whose source recipe is not in the session', () => {
    it('offers what it has, without failing', () => {
        expect(renderedGroups(inheriting({sourceRecipe: null}).render())).toEqual([
            [OWN, []],
            ['presets', ['p-vvvh']]
        ])
    })
})
