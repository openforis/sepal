// Text fields keep the browser's own keys for what is typed, such as its undo. Other inputs, such as checkboxes,
// have none.
export const isEditable = element =>
    !!element?.closest?.(EDITABLE)

// The text fields SEPAL renders: Input's text, number and password types, Textarea, and the code editor's
// contenteditable.
const EDITABLE = [
    ...['text', 'number', 'password'].map(type => `input[type="${type}" i]`),
    'textarea',
    '[contenteditable]:not([contenteditable="false" i])'
].join(', ')
