import {actionBuilder} from '~/action-builder'
import {select} from '~/store'
import {msg} from '~/translate'
import {uuid} from '~/uuid'

const nextSelectedTabId = (id, statePath) => {
    const tabs = select([statePath, 'tabs'])
    const tabIndex = tabs.findIndex(tab => tab.id === id)
    const first = tabIndex === 0
    const last = tabIndex === tabs.length - 1
    if (!last) {
        return tabs[tabIndex + 1].id
    }
    if (!first) {
        return tabs[tabIndex - 1].id
    }
    return null
}

export const addTab = (statePath, type, placeholder = msg('widget.tabs.newTab')) => {
    const id = uuid()
    const tab = {id, type, placeholder, title: ''}
    actionBuilder('ADD_TAB')
        .push([statePath, 'tabs'], tab)
        .set([statePath, 'selectedTabId'], id)
        .dispatch()
    return tab
}

// Callers may close what was never opened, such as each recipe of a removal. A path to a tab that is not there
// would add it, and closing it would then select the tab after it: with several, an empty tab shows for a moment.
export const closeTab = (id, statePath, nextId) => {
    if (!select([statePath, 'tabs'])?.some(tab => tab.id === id)) {
        return
    }
    actionBuilder('CLOSING_TAB')
        .set([statePath, 'tabs', {id}, 'ui.closing'], true)
        .dispatch()
    setImmediate(() =>
        actionBuilder('CLOSE_TAB')
            .set([statePath, 'selectedTabId'], nextId || selectedAfterClosing(id, statePath))
            .del([statePath, 'tabs', {id}])
            .dispatch()
    )
}

const selectedAfterClosing = (id, statePath) => {
    const selectedTabId = select([statePath, 'selectedTabId'])
    return selectedTabId && selectedTabId !== id
        ? selectedTabId
        : nextSelectedTabId(id, statePath)
}

export const renameTab = (title, tabPath, onTitleChanged) => {
    actionBuilder('RENAME_TAB')
        .set([tabPath, 'title'], title)
        .dispatch()
    setImmediate(() => onTitleChanged && onTitleChanged(select(tabPath)))
}

// setTabPlaceholder — name a tab from what it currently holds (the terminal names its tab after
// the session it is attached to). It writes the placeholder, not the title, so a tab the user has
// renamed by hand keeps that name; an empty placeholder restores the default label.
export const setTabPlaceholder = (placeholder, statePath, id) => {
    actionBuilder('SET_TAB_PLACEHOLDER')
        .set([statePath, 'tabs', {id}, 'placeholder'], placeholder || msg('widget.tabs.newTab'))
        .dispatch()
}

export const selectTab = (id, statePath) => {
    actionBuilder('SELECT_TAB')
        .set([statePath, 'selectedTabId'], id)
        .dispatch()
}

// reorderedTabs — pure: the given tab entries in `ids` order. Unknown ids are ignored;
// entries missing from `ids` keep their relative order at the end (defensive — a tab
// added while a drag is in flight must not vanish).
export const reorderedTabs = (tabs, ids) => {
    const tabById = new Map(tabs.map(tab => [tab.id, tab]))
    const ordered = ids
        .map(id => tabById.get(id))
        .filter(Boolean)
    const leftover = tabs.filter(({id}) => !ids.includes(id))
    return [...ordered, ...leftover]
}

// reorderTabs — rewrite the tabs array in the given id order, mapping ids onto the
// CURRENT store entries so concurrent tab-field updates (rename, busy flags) are kept.
// Selection is by selectedTabId and is unaffected by order.
export const reorderTabs = (statePath, ids) => {
    actionBuilder('REORDER_TABS')
        .set([statePath, 'tabs'], reorderedTabs(select([statePath, 'tabs']) || [], ids))
        .dispatch()
}
