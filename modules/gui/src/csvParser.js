import Papa from 'papaparse'

export const parseCsvChunks = (input, {chunk, complete, error}) => Papa.parse(input, {
    header: true,
    dynamicTyping: true,
    skipEmptyLines: 'greedy',
    chunk: ({data: rows, meta: {fields: columns}}) => chunk({rows, columns}),
    complete,
    error
})
