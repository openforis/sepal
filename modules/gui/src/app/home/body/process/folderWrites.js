import {BehaviorSubject, defer, filter, finalize, ignoreElements, take} from 'rxjs'

// Every folder write answers with the whole folder list. A listing asked for while one is running or starts can
// date from before it, so loadFolders$ uses these counts to wait for writes and to drop such a listing.
class FolderWrites {
    #pending$ = new BehaviorSubject(0)
    #sequence = 0

    track(write$) {
        return defer(() => {
            this.#sequence++
            this.#pending$.next(this.#pending$.value + 1)
            return write$.pipe(finalize(() => this.#pending$.next(this.#pending$.value - 1)))
        })
    }

    mark() {
        return {sequence: this.#sequence, pending: this.#pending$.value}
    }

    idle$() {
        return this.#pending$.pipe(
            filter(pending => pending === 0),
            take(1),
            ignoreElements()
        )
    }
}

export const folderWrites = new FolderWrites()
