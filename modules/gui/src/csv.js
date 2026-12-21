import {Observable} from 'rxjs'

export const parseCsv$ = input => new Observable(subscriber => {
    // Vite bundles the worker so PapaParse can run without serializing its parser.
    const worker = new Worker(new URL('./csvWorker.js', import.meta.url), {type: 'module'})
    subscriber.add(() => worker.terminate())

    const rows = []
    let columns = []
    worker.onmessage = ({data}) => {
        switch (data.type) {
            case 'chunk':
                columns = data.columns ?? columns
                for (const row of data.rows) rows.push(row)
                break
            case 'complete':
                subscriber.next({rows, columns})
                subscriber.complete()
                break
            case 'error':
                subscriber.error(new Error(data.message))
                break
        }
    }
    worker.onerror = event => subscriber.error(event.error || new Error(event.message))
    worker.onmessageerror = () => subscriber.error(new Error('Could not read the CSV worker response'))
    worker.postMessage(input)
})
