export const SENTINEL_1 = 'SENTINEL_1'
export const ALOS_2 = 'ALOS_2'

const polarisationsBySensor = new Map([
    [SENTINEL_1, ['VV', 'VH']],
    [ALOS_2, ['HH', 'HV']]
])

export const RADAR_SENSORS = [...polarisationsBySensor.keys()]

export const radarPolarisations = sensor => {
    const polarisations = polarisationsBySensor.get(sensor)
    if (!polarisations) {
        throw new Error(`Unsupported radar sensor: ${sensor}`)
    }
    return polarisations
}

export const radarRatioBand = (co, cross) => `ratio_${co}_${cross}`
