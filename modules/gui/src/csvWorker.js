import {parseCsvChunks} from './csvParser'

self.onmessage = ({data: input}) => parseCsvChunks(input, {
    chunk: result => self.postMessage({type: 'chunk', ...result}),
    complete: () => self.postMessage({type: 'complete'}),
    error: error => self.postMessage({type: 'error', message: error.message})
})
