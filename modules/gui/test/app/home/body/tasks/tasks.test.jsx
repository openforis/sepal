import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {Tasks} from '~/app/home/body/tasks/tasks'
import crudItemStyles from '~/widget/crudItem.module.css'
import {stubFastListLayout} from '~test/fastListLayout.test.fixtures'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

describe('Tasks', () => {
    it('shows the folders of a recipe task once they load', async () => {
        const task = recipeTask({folderId: 'brazil', recipeName: 'Mosaic 2024'})
        await renderTasks({tasks: [task], folders: []})

        await renderTasks({tasks: [task], folders: [folder('amazon', 'Amazon'), folder('brazil', 'Brazil', 'amazon')]})

        expect(descriptions()).toEqual(['/Amazon/Brazil/Mosaic 2024'])
    })

    it('finds the folder of a task made before projects were renamed folders', async () => {
        const task = recipeTask({projectId: 'brazil', recipeName: 'Mosaic 2024'})

        await renderTasks({tasks: [task], folders: [folder('brazil', 'Brazil')]})

        expect(descriptions()).toEqual(['/Brazil/Mosaic 2024'])
    })

    it('gives the whole path of a recipe task on hover, as the row may cut it', async () => {
        const task = recipeTask({folderId: 'brazil', recipeName: 'Mosaic 2024'})

        await renderTasks({tasks: [task], folders: [folder('amazon', 'Amazon'), folder('brazil', 'Brazil', 'amazon')]})

        expect(descriptionTooltips()).toEqual(['/Amazon/Brazil/Mosaic 2024'])
    })
})

describe('the search box of Tasks', () => {
    stubFastListLayout()

    it('takes a character typed while no text field has focus', async () => {
        await renderTasks({tasks: [recipeTask({recipeName: 'Mosaic 2024'})], folders: []})
        act(() => searchInput().blur())

        press('m')

        expect(searchInput().value).toBe('m')
        expect(document.activeElement).toBe(searchInput())
    })
})

let root

beforeEach(() => {
    vi.useFakeTimers()
    root = guiRoot()
})

afterEach(() => {
    root.dispose()
    vi.useRealTimers()
})

const renderTasks = ({tasks, folders}) => act(async () => {
    actionBuilder('SHOW_TASKS').set('tasks', tasks).set('process.folders', folders).dispatch()
    root.render(<Tasks/>)
})

const searchInput = () => root.container.querySelector('input[placeholder="tasks.filter.search.placeholder"]')

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

const descriptionElements = () => [...root.container.querySelectorAll(`.${crudItemStyles.description}`)]
const descriptions = () => descriptionElements().map(element => element.textContent)

const descriptionTooltips = () => {
    const [description] = descriptionElements()
    Object.defineProperties(description, {scrollWidth: {value: 200}, clientWidth: {value: 100}})
    act(() => description.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
    act(() => vi.advanceTimersByTime(1500))
    return [...document.querySelectorAll('.rc-tooltip .rc-tooltip-inner')].map(element => element.textContent)
}

const recipeTask = ({recipeName, ...taskInfo}) => ({
    id: 'task-1',
    name: `Retrieve recipe: ${recipeName}`,
    description: recipeName,
    status: 'COMPLETED',
    taskInfo: {recipeType: 'MOSAIC', destination: 'SEPAL', ...taskInfo}
})

const folder = (id, name, parentId = null) =>
    ({id, name, parentId})
