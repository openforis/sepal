// Runs load$() on request, one at a time. A request made while one runs waits for it and is run once after it;
// further requests made meanwhile are dropped, as that one run already answers them.
export const coalescedReload = load$ => {
    let running = false
    let queued = false

    const run = () => {
        running = true
        const settled = () => {
            running = false
            if (queued) {
                queued = false
                run()
            }
        }
        load$().subscribe({
            error: error => {
                console.error('Could not reload the recipe list', error)
                settled()
            },
            complete: settled
        })
    }

    return () => {
        if (running) {
            queued = true
        } else {
            run()
        }
    }
}
