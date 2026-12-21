// These are the collections the radar readers filter, independent of the selected corrections.
export const RADAR_COLLECTIONS = {
    SENTINEL_1: 'COPERNICUS/S1_GRD_FLOAT',
    ALOS_2: 'JAXA/ALOS/PALSAR-2/Level2_2/ScanSAR'
}

// The GRD_FLOAT collection carries the GRD scenes in linear units and uses its first day.
export const RADAR_COLLECTION_DATES = {
    'COPERNICUS/S1_GRD_FLOAT': {fromDate: '2014-10-03'},
    'JAXA/ALOS/PALSAR-2/Level2_2/ScanSAR': {fromDate: '2014-08-04'}
}
