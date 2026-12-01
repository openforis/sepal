import {reconcileInputReferences} from '../editing/inputIdentity'

// How Remapping's legend constraints follow an input being applied or removed: each keeps the identity of the source it
// reads and reconnects to it (editing/inputIdentity.js). The saved input list is the editor's.

export const remappingInputReferences = {
    follow({model, images, previousImages}) {
        const entries = model.legend?.entries
        return {
            updates: Array.isArray(entries)
                ? [{
                    path: 'legend.entries',
                    value: entries.map(entry => ({...entry, constraints: reconcileInputReferences(entry.constraints, images, previousImages)}))
                }]
                : []
        }
    }
}
