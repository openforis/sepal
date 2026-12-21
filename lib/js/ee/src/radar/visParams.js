import {radarRatioBand} from '#sepal/recipe/radar/sensors'

const getVisParams = (selectedBands, harmonicDependents, [co, cross], scale = 1) => {
    const bands = {
        [co]: {range: [-20, 0]},
        [`${co}_min`]: {range: [-25, 0]},
        [`${co}_mean`]: {range: [-20, 0]},
        [`${co}_med`]: {range: [-20, 0]},
        [`${co}_max`]: {range: [-17, 10]},
        [`${co}_std`]: {range: [0, 5]},
        [`${co}_cv`]: {range: [-6, 28]},
        [`${co}_res`]: {range: [0, 2.4], stretch: [1, 0.5]},
        [`${co}_t`]: {range: [-4, 4]},
        [`${co}_phase`]: {range: [-3.14, 3.14]},
        [`${co}_amp`]: {range: [0.5, 5]},
        [cross]: {range: [-25, -5]},
        [`${cross}_min`]: {range: [-34, -5]},
        [`${cross}_mean`]: {range: [-25, -5]},
        [`${cross}_med`]: {range: [-25, -5]},
        [`${cross}_max`]: {range: [-25, 2]},
        [`${cross}_std`]: {range: [0, 6]},
        [`${cross}_res`]: {range: [0, 2.4], stretch: [1, 0.5]},
        [`${cross}_t`]: {range: [-4, 4]},
        [`${cross}_phase`]: {range: [-3.14, 3.14]},
        [`${cross}_amp`]: {range: [0.5, 5]},
        [`${cross}_cv`]: {range: [0, 35]},
        [radarRatioBand(`${co}_med`, `${cross}_med`)]: {range: [2, 16]},
        NDCV: {range: [-1, 1]},
        [radarRatioBand(co, cross)]: {range: [3, 14]},
        constant: {range: [-280, 215]},
        dayOfYear: {range: [0, 366], palette: '00FFFF, 000099'},
        daysFromTarget: {range: [0, 183], palette: '008000, FFFF00, FF0000'}
    }
    const validBands = selectedBands.every(band => Object.keys(bands).includes(band))
    if (!validBands)
        return null // TODO: Do this better
    const min = selectedBands.map(band => bands[band].range[0] * scale)
    const max = selectedBands.map(band => bands[band].range[1] * scale)
    const stretch = selectedBands.map(band => bands[band].stretch)
    const palette = selectedBands.length === 1
        ? selectedBands[0].palette
        : null
    const hsv = harmonicDependents.length > 0
    return {bands: selectedBands, min, max, stretch, palette, hsv}
}

export {getVisParams}
