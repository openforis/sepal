import {inputSourceKey} from '#sepal/recipe/source/inputImagery'

// A reference to an input - a constraint, a used band - keeps its input's exact source identity when that input disappears. The imageId remains the execution
// reference; imageSource is only used to reconnect it on an applied input change. Existing references always refresh
// their source identity, including when an input's selected source changes. Ambiguous legacy inputs supply no identity
// and are never chosen as replacements.
export const reconcileInputReferences = (constraints, images, previousImages = images) => {
    if (!Array.isArray(constraints)) return constraints
    const byId = uniqueInputs(images, image => image?.imageId)
    const bySource = uniqueInputs(images, sourceOf)
    const previousById = uniqueInputs(previousImages, image => image?.imageId)
    const previousBySource = uniqueInputs(previousImages, sourceOf)
    return constraints.map(constraint => {
        if (!constraint || typeof constraint.image !== 'string' || !constraint.image) return constraint
        const {imageSource: retained, ...settings} = constraint
        const current = byId.get(constraint.image)
        const previous = previousById.get(constraint.image)
        const source = byId.has(constraint.image)
            ? current && bySource.get(sourceOf(current)) === current ? sourceOf(current) : null
            : previousById.has(constraint.image)
                ? previous && previousBySource.get(sourceOf(previous)) === previous ? sourceOf(previous) : null
                : typeof retained === 'string' ? retained : null
        const replacement = !byId.has(constraint.image) && bySource.get(source)
        return {
            ...settings,
            ...(source ? {imageSource: source} : {}),
            ...(replacement && byId.get(replacement.imageId) === replacement ? {image: replacement.imageId} : {})
        }
    })
}

export const sourceOf = image => ['ASSET', 'RECIPE_REF'].includes(image?.type) && typeof image.id === 'string'
    ? inputSourceKey(image)
    : null

export const uniqueInputs = (images, keyOf) => {
    const result = new Map()
    images.forEach(image => {
        const key = keyOf(image)
        if (typeof key === 'string' && key) result.set(key, result.has(key) ? null : image)
    })
    return result
}
