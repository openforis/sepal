import {coalescedReload} from './coalescedReload'
import {loadFolders$, loadRecipes$} from './recipe'

// The recipe module names the lists that changed: on every committed list write of any tab of the user, and on
// each (re)subscription, which covers a reconnect and a restart of the module.
export const watchListChanges = downstream$ => {
    const reload = {
        folders: coalescedReload(loadFolders$),
        recipes: coalescedReload(loadRecipes$)
    }
    return downstream$.subscribe({
        next: ({data}) => data?.changed?.forEach(list => reload[list]?.()),
        error: error => console.error('Recipe list change stream failed', error)
    })
}
