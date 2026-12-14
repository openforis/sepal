import {act} from 'react'
import {BehaviorSubject, NEVER, of, throwError} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {WorkspaceDestination} from '~/app/home/body/process/recipe/retrieve/workspaceDestination'
import {Form} from '~/widget/form'
import {withForm} from '~/widget/form/form'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'
import {hoveredTooltipLines} from '~test/widget/form/feedbackTooltip.test.fixtures'

import {PanelRecipe} from '../../recipeSession/activatePanel.test.fixtures'
import {stubPanelApi} from '../../recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '../../recipeSession/recipeSession.test.fixtures'

stubMessages(key => key)

// Each folder's listing, as the user-files module reports it.
const WORKSPACE = {
    '': {downloads: {dir: true}},
    downloads: {'nodata-check': {dir: true}},
    'downloads/nodata-check': {'stack.vrt': {}}
}

stubPanelApi(() => ({
    userFiles: {
        ws: () => userFilesWs(),
        listFiles$: path => WORKSPACE[path]
            ? of({count: Object.keys(WORKSPACE[path]).length})
            : throwError(() => ({status: 404})),
        createFolder$: path => of({path})
    }
}))

const VALIDATION_DEBOUNCE_MS = 750

describe('choosing the export folder\'s parent in the Workspace browser', () => {
    it('moves the export folder into the selected parent', () => {
        mount('nodata-check')

        openBrowser()
        selectFolder('downloads')
        apply()

        expect(exportFolder()).toBe('downloads/nodata-check')
    })

    it('moves the export folder into a parent it creates', () => {
        mount('nodata-check')

        openBrowser()
        selectFolder('downloads')
        createFolder('run-2')
        apply()

        expect(exportFolder()).toBe('downloads/run-2/nodata-check')
    })

    it('keeps an export folder typed below an existing one', () => {
        mount('downloads/nodata-check')

        openBrowser()
        typeFolder('downloads/nodata-check/run-3')
        apply()

        expect(exportFolder()).toBe('downloads/nodata-check/run-3')
    })

    it('refuses an export folder that is not empty', () => {
        vi.useFakeTimers()
        mount('nodata-check')

        openBrowser()
        selectFolder('downloads')
        apply()
        act(() => vi.advanceTimersByTime(VALIDATION_DEBOUNCE_MS))

        expect(errors()).toEqual(['widget.workspaceDestination.notEmpty'])
    })
})

describe('the export folder field', () => {
    it('shows its help text', () => {
        vi.useFakeTimers()
        mount('downloads/nodata-check')

        expect(helpText()).toEqual([HELP])
    })
})

const DestinationForm = withForm({
    fields: {exportFolder: new Form.Field()},
    mapStateToProps: (_state, {exportFolder}) => ({values: {exportFolder}})
})(
    ({inputs: {exportFolder}}) => <WorkspaceDestination label={LABEL} tooltip={HELP} workspacePathInput={exportFolder}/>
)

const LABEL = 'Export folder'
const HELP = 'Where the export goes'

let root

afterEach(() => {
    root?.dispose()
    vi.useRealTimers()
})

const mount = exportFolder => {
    const id = 'recipe'
    root = guiRoot({
        process: {folders: [], loadedRecipes: {[id]: {id, title: 'recipe'}}, tabs: []},
        user: {currentUser: {}}
    }, store => {
        installStore(store, {load$: () => NEVER})
        return disposeInstalledSessions
    })
    root.render(
        <PanelRecipe id={id}>
            <DestinationForm exportFolder={exportFolder}/>
        </PanelRecipe>
    )
}

// The user-files websocket: reports the listing of each folder the browser starts watching.
const userFilesWs = () => {
    const downstream$ = new BehaviorSubject({ready: true})
    const upstream$ = {
        next: ({monitor = []}) => monitor
            .filter(path => WORKSPACE[path])
            .forEach(path => downstream$.next({data: {path, items: WORKSPACE[path]}}))
    }
    return {downstream$, upstream$}
}

const field = () => document.querySelector(`[data-label="${LABEL}"]`)
const browser = () => document.querySelector('[data-label="widget.workspaceDestination.browser.path"]')
const exportFolder = () => field().querySelector('input').value

const click = element => act(() => element.dispatchEvent(new MouseEvent('click', {bubbles: true})))

const buttonLabelled = label => [...document.querySelectorAll('button')]
    .find(button => button.textContent === label)

const openBrowser = () => click(field().querySelector('button'))

const selectFolder = name => click(
    [...browser().querySelectorAll('[data-hook="option"]')].find(option => option.textContent === name)
)

const createFolder = name => {
    click(buttonLabelled('widget.workspaceDestination.browser.createFolder.label'))
    const input = document.querySelector('input[placeholder="widget.workspaceDestination.browser.createFolder.placeholder"]')
    setValue(input, name)
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
}

const typeFolder = path => setValue(browser().querySelector('input'), path)

const apply = () => click(buttonLabelled('button.apply'))

// What the field's label says of it as errors: the tooltip of the icon marking them.
const errors = () => {
    const icon = field().querySelector('[data-feedback="error"]')
    return icon ? hoveredTooltipLines(icon) : []
}

const helpText = () => {
    const icon = field().querySelector('[data-feedback="tooltip"]')
    return icon ? hoveredTooltipLines(icon) : []
}

const setValue = (input, text) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
})
