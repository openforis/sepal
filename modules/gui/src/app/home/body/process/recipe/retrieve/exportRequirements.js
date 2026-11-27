import {
    physicalDestinationCompatibility,
    VALID_SELECTION
} from '#sepal/recipe/output/physicalDestinationCompatibility'

export const pyramidingPolicies = {

    //  For change detection recipes - specified band uses 'mode', others use 'mean'
    changeBased: bandName => bands => {
        const policy = {}
        bands.forEach(band => policy[band] = band === bandName ? 'mode' : 'mean')
        return policy
    },

    //  Earth Engine's own default, stated. Only ever a fallback: subordinate to a declared policy and applied to
    //  verified scalar bands alone - it says nothing about whether averaging suits a band.
    mean: {'.default': 'mean'}
}

// The physical schema resolves selected names in output order and determines the allowed destinations. Earth Engine
// also needs a declared policy or verified scalar fallback for every selected band. Policies are carried verbatim and
// resolved when Earth Engine is requested or the caller is deciding whether to offer it.
export const exportRequirements = (physicalBands, {bands, useAllBands, fallbackPyramidingPolicy, destination}) => {
    const compatibility = physicalDestinationCompatibility({bands: physicalBands, selectedBandNames: bands, useAllBands})
    if (compatibility.selectionStatus !== VALID_SELECTION) {
        return {compatibility, destinations: null}
    }
    const selected = compatibility.selectedBands
    const {pyramidingPolicy, policyError} = destination === undefined || destination === 'GEE'
        ? earthEnginePolicies(selected, fallbackPyramidingPolicy)
        : {}
    return {
        compatibility,
        destinations: {...compatibility.destinations, GEE: compatibility.destinations.GEE && !policyError},
        pyramidingPolicy,
        policyError,
        selectedBandNames: selected.map(({name}) => name)
    }
}

const earthEnginePolicies = (selected, fallbackPyramidingPolicy) => {
    const policyByBand = new Map()
    const missingScalarPolicies = []
    for (const {name, dataType, pyramidingPolicy} of selected) {
        if (isNonBlankPolicy(pyramidingPolicy)) {
            policyByBand.set(name, pyramidingPolicy)
        } else if (fallbackPyramidingPolicy === undefined) {
            return {policyError: `Selected band "${name}" has no resolved Earth Engine pyramiding policy`}
        } else if (dataType?.arrayDimensions !== 0) {
            return {policyError: `Selected band "${name}" is not a verified scalar band eligible for fallback policy`}
        } else {
            missingScalarPolicies.push(name)
        }
    }
    if (missingScalarPolicies.length) {
        const fallbackPolicies = typeof fallbackPyramidingPolicy === 'function'
            ? fallbackPyramidingPolicy(missingScalarPolicies)
            : fallbackPyramidingPolicy
        for (const name of missingScalarPolicies) {
            const policy = fallbackPolicyForBand(fallbackPolicies, name)
            if (!isNonBlankPolicy(policy)) {
                return {policyError: `Fallback pyramiding policy does not provide selected scalar band "${name}"`}
            }
            policyByBand.set(name, policy)
        }
    }
    return {pyramidingPolicy: Object.fromEntries(selected.map(({name}) => [name, policyByBand.get(name)]))}
}

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const isNonBlankPolicy = policy => typeof policy === 'string' && Boolean(policy.trim())
const fallbackPolicyForBand = (fallbackPolicies, name) => {
    if (!fallbackPolicies || typeof fallbackPolicies !== 'object' || Array.isArray(fallbackPolicies)) {
        return undefined
    }
    if (hasOwn(fallbackPolicies, name)) {
        return fallbackPolicies[name]
    }
    return hasOwn(fallbackPolicies, '.default')
        ? fallbackPolicies['.default']
        : undefined
}
