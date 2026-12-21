import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {Form} from '~/widget/form'
import {withForm} from '~/widget/form/form'
import {PortalContainer} from '~/widget/portal'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// What AssetCombo hands its `onLoaded` callback after loading an asset's metadata, in a form over a real store.
//
// `/assetMetadata` returns both `bands` - full descriptors, `{id, data_type, crs, ...}` - and `bandNames`, the
// plain names. The visualizations are looked up by name: `${band}_class_names` and friends, so a descriptor
// interpolates to `[object Object]_class_names` and no categorical visualization is ever found. Which of the two
// lists the combo passes on is therefore the whole behaviour under test. How each property decodes belongs to
// assetVisualizationParser.test.js.

stubMessages(key => key)

const requests = []

stubPanelApi(() => ({
    gee: {
        assetMetadata$: ({asset}) => {
            const answer$ = new Subject()
            requests.push({id: asset, answer$})
            return answer$
        },
        datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}})
    }
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ASSET_ID = 'users/me/my-asset'

let root, container, restoreStore, payloads

beforeEach(() => {
    requests.length = 0
    payloads = []
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

describe('categorical visualizations from class properties', () => {
    it('derives one from a band whose class properties are complete', async () => {
        const [payload] = await loaded(metadataOf({bandNames: ['class'], properties: classProperties('class')}))

        expect(payload.visualizations).toEqual([{
            type: 'categorical',
            bands: ['class'],
            labels: ['Forest', 'Water'],
            values: [1, 2],
            min: [1],
            max: [2],
            palette: ['#008000', '#0000FF'],
            id: expect.any(String)
        }])
    })

    it('derives one per band, in the order the metadata lists them, each with its own generated id', async () => {
        const [{visualizations}] = await loaded(metadataOf({
            bandNames: ['cover', 'change'],
            properties: {...classProperties('change'), ...classProperties('cover')}
        }))

        expect(visualizations.map(({bands}) => bands[0])).toEqual(['cover', 'change'])
        expect(new Set(visualizations.map(({id}) => id)).size).toBe(2)
    })

    it('ignores class properties for a band the asset does not have', async () => {
        const [{visualizations}] = await loaded(metadataOf({bandNames: ['other'], properties: classProperties('class')}))

        expect(visualizations).toEqual([])
    })
})

describe('serialized visualizations alongside them', () => {
    it('come first, and are decoded as the parser decodes them', async () => {
        const [{visualizations}] = await loaded(metadataOf({
            bandNames: ['class'],
            properties: {
                visualization_0_type: 'rgb',
                visualization_0_bands: 'class,class,class',
                visualization_0_baseBands: 'class,class,class',
                visualization_0_name: 'a\\, b',
                ...classProperties('class')
            }
        }))

        expect(visualizations.map(({type}) => type)).toEqual(['rgb', 'categorical'])
        expect(visualizations[0].name).toBe('a, b')
    })
})

describe('the rest of the callback payload', () => {
    it('reports the asset id and the metadata object it was given', async () => {
        const metadata = metadataOf({bandNames: ['class'], properties: classProperties('class')})

        const [payload] = await loaded(metadata)

        expect(payload.asset).toBe(ASSET_ID)
        expect(payload.metadata).toBe(metadata)
    })

    it('leaves the band descriptors exactly as they arrived', async () => {
        const metadata = metadataOf({bandNames: ['class'], properties: classProperties('class')})
        const before = JSON.parse(JSON.stringify(metadata))

        await loaded(metadata)

        expect(metadata).toEqual(before)
    })

    it('reports no visualizations for metadata that describes no bands', async () => {
        const [payload] = await loaded({type: 'Image', id: ASSET_ID, properties: {}})

        expect(payload.visualizations).toBeUndefined()
    })

    it('reports no visualizations when canonical band names are absent', async () => {
        const [payload] = await loaded({
            type: 'Image',
            id: ASSET_ID,
            bands: [{id: 'class'}],
            properties: classProperties('class')
        })

        expect(payload.visualizations).toBeUndefined()
    })
})

// The metadata shape `/assetMetadata` actually returns.
const metadataOf = ({bandNames, properties = {}}) => ({
    type: 'Image',
    id: ASSET_ID,
    bandNames,
    bands: bandNames.map(id => ({
        id,
        data_type: {type: 'PixelType', precision: 'int', min: 0, max: 255},
        crs: 'EPSG:4326',
        crs_transform: [1, 0, 0, 0, 1, 0]
    })),
    properties
})

const classProperties = (band, {names = 'Forest,Water', values = '1,2', palette = 'green,blue'} = {}) => ({
    [`${band}_class_names`]: names,
    [`${band}_class_values`]: values,
    [`${band}_class_palette`]: palette
})

const fields = {
    asset: new Form.Field()
}

const AssetEditor = withForm({fields})(({inputs}) =>
    <Form.AssetCombo
        input={inputs.asset}
        label='asset'
        allowedTypes={['Image']}
        onLoaded={payload => payloads.push(payload)}/>
)

// What the combo hands on once Earth Engine answers for the asset the form starts with.
const loaded = async metadata => {
    const initialState = {
        assets: {user: [{id: ASSET_ID, type: 'Image', updateTime: 'T1'}], other: []},
        dimensions: {width: 1024, height: 768}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <AssetEditor values={{asset: ASSET_ID}}/>
            </EventShield>
        </Provider>
    ))
    await act(async () => {})
    await act(async () => {
        const {answer$} = requests.at(-1)
        answer$.next(metadata)
        answer$.complete()
    })
    return payloads
}
