import _ from 'lodash'

import {uuid} from '~/uuid'

export const calculationBands = values =>
    makeUnique(renameBands(values))

const renameBands = ({imageId, name, includedBands, defaultBandName, bandName, bandId, bandRenameStrategy, regex, bandRename}) => {
    if (includedBands.length === 1) {
        return [{...includedBands[0], userBandName: bandName, name: bandName || defaultBandName || includedBands[0].name}]
    } else if (bandRenameStrategy === 'PREFIX') {
        return includedBands.map(band => ({...band, name: bandRename + band.name}))
    } else if (bandRenameStrategy === 'SUFFIX') {
        return includedBands.map(band => ({...band, name: band.name + bandRename}))
    } else if (bandRenameStrategy === 'REGEX') {
        return includedBands.map(band => ({...band, name: band.name.replace(new RegExp(regex), bandRename)}))
    } else {
        // A FUNCTION calculation's one band keeps the identity it was saved with, which its output follows.
        return [{
            id: bandId || uuid(),
            imageId: imageId,
            imageName: name,
            name: bandName || defaultBandName,
            type: 'continuous',
            legendEntries: []
        }]
    }
}

// A name an earlier band already has is given the suffix after the highest `<name>_<n>` anywhere in the list - generated
// names included - so no two bands share a name, however many repeat it and whatever suffixed names the list holds.
// Suffixes are counted exactly, however long.
const makeUnique = bands => {
    const names = bands.map(({name}) => name)
    return bands.map((band, index) => {
        if (!names.slice(0, index).includes(band.name)) {
            return band
        }
        const suffixed = new RegExp(`^${_.escapeRegExp(band.name)}_(\\d+)$`)
        const highest = names
            .map(name => suffixed.exec(name)?.[1])
            .filter(Boolean)
            .reduce((highest, suffix) => BigInt(suffix) > highest ? BigInt(suffix) : highest, 0n)
        names[index] = `${band.name}_${highest + 1n}`
        return {...band, name: names[index]}
    })
}
