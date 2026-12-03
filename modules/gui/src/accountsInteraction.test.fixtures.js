// A button that tells a press from a hold listens on its wrapper, not on the button.
export const pressButton = button =>
    ['mouseenter', 'mousedown', 'mouseup'].forEach(type => button.parentElement.dispatchEvent(new MouseEvent(type)))

export const typeInto = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
}
