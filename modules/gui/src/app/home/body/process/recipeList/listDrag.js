import {filter, map, startWith, switchMap, takeUntil} from 'rxjs'

import {canDropInto, ROOT} from './recipeTree'

// onTarget hears where a drag would drop, {folderId} or null; onDrop hears where a released drag goes, unless it was
// cancelled with Escape or ended where nothing takes it. Returns the subscriptions.
export const watchRowDrags = (drag$, {targetAt, onTarget, onDrop}) => {
    let dragged = null
    let target = null
    const release$ = drag$.pipe(filter(({dragging}) => dragging === false))
    return [
        drag$.pipe(
            filter(({dragging}) => dragging === true),
            switchMap(({value, coords}) => {
                dragged = value
                return drag$.pipe(
                    takeUntil(release$),
                    map(({coords}) => coords),
                    startWith(coords)
                )
            }),
            map(coords => coords ? targetAt(dragged, coords) : null)
        ).subscribe(next => {
            target = next
            onTarget({dragging: true, target})
        }),
        release$.subscribe(({cancelled}) => {
            const drop = !cancelled && dragged && target ? {dragged, folderId: target.folderId} : null
            dragged = null
            target = null
            onTarget({dragging: false, target: null})
            drop && onDrop(drop)
        })
    ]
}

// The dragged copy of the row ignores the pointer, so hit testing reaches the folder row or the Home beneath it.
export const dropTargetAt = (folders, dragged, {x, y}) => {
    const element = document.elementFromPoint(x, y)?.closest('[data-drop-folder-id], [data-drop-home]')
    if (!element) {
        return null
    }
    const folderId = element.hasAttribute('data-drop-home')
        ? ROOT
        : element.getAttribute('data-drop-folder-id')
    return canDropInto({folders, dragged, targetFolderId: folderId})
        ? {folderId}
        : null
}
