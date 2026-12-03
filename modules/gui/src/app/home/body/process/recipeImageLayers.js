import {AssetImageLayer} from './recipe/asset/assetImageLayer'
import {BandMathImageLayer} from './recipe/bandMath/bandMathImageLayer'
import {BaytsAlertsImageLayer} from './recipe/baytsAlerts/baytsAlertsImageLayer'
import {BaytsHistoricalImageLayer} from './recipe/baytsHistorical/baytsHistoricalImageLayer'
import {CCDCImageLayer} from './recipe/ccdc/ccdcImageLayer'
import {CCDCSliceImageLayer} from './recipe/ccdcSlice/ccdcSliceImageLayer'
import {ChangeAlertsImageLayer} from './recipe/changeAlerts/changeAlertsImageLayer'
import {ClassChangeImageLayer} from './recipe/classChange/classChangeImageLayer'
import {ClassificationImageLayer} from './recipe/classification/classificationImageLayer'
import {DiasImageLayer} from './recipe/dias/diasImageLayer'
import {IndexChangeImageLayer} from './recipe/indexChange/indexChangeImageLayer'
import {LandTrendrImageLayer} from './recipe/landTrendr/landTrendrImageLayer'
import {MaskingImageLayer} from './recipe/masking/maskingImageLayer'
import {OpticalMosaicImageLayer} from './recipe/opticalMosaic/opticalMosaicImageLayer'
import {PhenologyImageLayer} from './recipe/phenology/phenologyImageLayer'
import {PlanetMosaicImageLayer} from './recipe/planetMosaic/planetMosaicImageLayer'
import {PyeoAlertsImageLayer} from './recipe/pyeoAlerts/pyeoAlertsImageLayer'
import {RadarMosaicImageLayer} from './recipe/radarMosaic/radarMosaicImageLayer'
import {RegressionImageLayer} from './recipe/regression/regressionImageLayer'
import {RemappingImageLayer} from './recipe/remapping/remappingImageLayer'
import {StackImageLayer} from './recipe/stack/stackImageLayer'
import {TimeSeriesImageLayer} from './recipe/timeSeries/timeSeriesImageLayer'
import {UnsupervisedClassificationImageLayer} from './recipe/unsupervisedClassification/unsupervisedClassificationImageLayer'

export const recipeRendererFor = recipeType => renderers.get(recipeType)

const renderers = new Map([
    ['MOSAIC', OpticalMosaicImageLayer],
    ['RADAR_MOSAIC', RadarMosaicImageLayer],
    ['PLANET_MOSAIC', PlanetMosaicImageLayer],
    ['CLASSIFICATION', ClassificationImageLayer],
    ['UNSUPERVISED_CLASSIFICATION', UnsupervisedClassificationImageLayer],
    ['REGRESSION', RegressionImageLayer],
    ['STACK', StackImageLayer],
    ['BAND_MATH', BandMathImageLayer],
    ['CLASS_CHANGE', ClassChangeImageLayer],
    ['INDEX_CHANGE', IndexChangeImageLayer],
    ['REMAPPING', RemappingImageLayer],
    ['CHANGE_ALERTS', ChangeAlertsImageLayer],
    ['DIAS', DiasImageLayer],
    ['PYEO_ALERTS', PyeoAlertsImageLayer],
    ['CCDC', CCDCImageLayer],
    ['CCDC_SLICE', CCDCSliceImageLayer],
    ['TIME_SERIES', TimeSeriesImageLayer],
    ['PHENOLOGY', PhenologyImageLayer],
    ['LANDTRENDR', LandTrendrImageLayer],
    ['MASKING', MaskingImageLayer],
    ['BAYTS_HISTORICAL', BaytsHistoricalImageLayer],
    ['BAYTS_ALERTS', BaytsAlertsImageLayer],
    ['ASSET_MOSAIC', AssetImageLayer]
])
