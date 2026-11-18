# Regression: GEDI calibrated with field plots

Proposal. A Regression training data set whose points are GEDI footprints, valued by a biomass model fitted locally to
field plots, following Bullock et al. 2023 (Environ. Res. Lett. 18 085001,
[doi:10.1088/1748-9326/acdf03](https://doi.org/10.1088/1748-9326/acdf03)): pair each plot with the nearest suitable
GEDI shot, fit plot biomass to the shots' height metrics by ordinary least squares as the GEDI L4A models are fitted,
and predict every footprint with that model. The Regression then trains its wall-to-wall model on the calibrated
footprints like any other points. Pascual et al. 2025 (J. Environ. Manage. 375 124313) compare this nearest-shot
pairing with alternatives in Spain. Current Regression behavior is in
[docs/recipes/regression.md](../../recipes/regression.md).

Out of scope: hybrid or model-based area estimates and their variances (Bullock's stratum means), automatic model
selection over predictor combinations (Bullock fitted some 21 000 and chose manually), map-level calibration of the
prediction (a recipe-level option for any training data), and geostatistical models with spatial random effects
(Hunka et al. 2025), which need fitting outside Earth Engine.

## Model

A data set of type `GEDI_CALIBRATED` in `trainingData.dataSets`:

```js
{
    type: 'GEDI_CALIBRATED',
    dataSetId, name,
    plots: {eeTable, valueColumn, dateColumn},          // dateColumn optional
    gedi: {fromDate, toDate, minSensitivity: 0.95, leafOnOnly: true},
    matching: {
        maxDistance: 200,                               // metres from the plot
        maxElevationDifference: 2,                      // metres, null to ignore
        undisturbed: true,                              // no forest loss between plot and shot
        forestMask: null                                // optional image: both in its forest
    },
    model: {
        response: 'SQRT',                               // or 'NONE'
        predictors: [                                   // L2A rh*, L2B cover; 'agbd' adds L4A biomass
            {band: 'rh5', transform: 'NONE'},
            {band: 'rh45', transform: 'SQRT'},          // sqrt(rh45 + 100) for relative heights
            {band: 'rh91', transform: 'SQRT'}
        ]
    },
    footprintCount: 5000                                // footprints the Regression trains on, at most
}
```

The defaults are Bullock's pairing rules and selected model form. It stores no `referenceData`: like a `RECIPE` data
set, its points are produced when the recipe runs. GEDI is a fixed public collection, so the only source it adds is the
plot table, read at execution - unlike an `EE_TABLE` data set, whose rows are copied when it is applied.

## Execution

A new module, `lib/js/ee/src/regression/gediCalibration.js`, builds the calibrated footprints for one data set:

1. **Shots.** `LARSE/GEDI/GEDI02_A_002_MONTHLY` within the date range, masked to the L2A quality flag, the degrade
   flag and `sensitivity >= minSensitivity`. L2B (`GEDI02_B_002_MONTHLY`) and L4A (`GEDI04_A_002_MONTHLY`) are
   joined per month on the same footprint pixels where a predictor needs them, and L4A's quality flag excludes
   leaf-off shots where `leafOnOnly` holds. Each monthly image is sampled at its footprint pixels with geometries,
   the predictors, the shot's elevation and date as properties. Where several months hold a shot at one pixel, the
   most sensitive is taken. Tiles are in their own UTM zone, so shots are sampled on the grid of the tile covering the
   sampled area's centre; one spanning zones has its other shots reprojected to it.
2. **Pairs.** Each plot with a value samples the shots within its own reach and is paired with the nearest meeting
   every matching rule: within `maxDistance`; ground elevation within `maxElevationDifference` of the
   plot's, both read from one DEM; no Hansen Global Forest Change loss at the plot between the plot's year (where
   `dateColumn` gives it) and the shot's; and, with a `forestMask`, both in forest. Plots without a match are omitted.
   Every plot in the table calibrates, whatever the recipe's area. Sampling shots over the plots' whole extent instead
   does not finish for a national inventory.
3. **Fit.** Ordinary least squares over the pairs (`ee.Array.matrixSolve`), read once into one array that every
   statistic, fold and correlation is computed of, a constant column first, each predictor
   transformed as configured. Relative heights are offset by 100 m whatever their transform, as Bullock offsets them,
   so published coefficients apply as they stand. With a `SQRT` response, predictions are clamped at zero, squared and
   multiplied by the ratio correction factor `Σ value / Σ prediction²` over the pairs (Snowdon 1991), as Bullock and
   GEDI L4A back-transform.
4. **Footprints.** At most `footprintCount` shots within the recipe's geometry (that of its first input image),
   filtered as in step 1: a cluster sample, all shots within 2.5 km of randomly placed centres, drawn at random down
   to the count, each given the calibrated prediction as `value`. Fewer where clusters hold fewer shots.

`classify` in `regression.js` takes these as further reference points: `getTrainingData$` samples them over the
recipe's own inputs like stored points, and `getSamples$` includes them, so a Regression reusing this one trains on
them too. Execution filters only data sets storing `referenceData` into the stored points.

Diagnostics of the fit - pairs, coefficients with standard errors and t-values, correction factor, R², RMSE and
10-fold cross-validated RMSE of the back-transformed predictions, and the correlation of each pair of predictors - are
to be set as properties of the exported image (`calibration_<dataSetId>_*`), so a retrieved map records the model
behind it (see Editor). Fewer pairs than `numX + 2` fails the image with an error naming the data set; nothing runs on an under-determined
fit.

## Readiness

`trainingData.js` treats every non-`RECIPE` data set as stored points. A `GEDI_CALIBRATED` data set instead counts as
training data when it names a plot table, a value column and at least one predictor: `noTrainingData` no longer holds
for it, and `samplingRecords` counts its recipe as one sampling points, so `MISSING_TRAINING_FEATURES` judges a
Regression reusing it. It holds no classes, so Classification's sample-count needs never see it; the type is offered
only by Regression.

`regression.js` (shared) declares its plot table, and its forest mask where one is given, as sources in the
`TRAINING_DATA_SOURCE` role, read at execution like an asset: a missing or inaccessible one refuses the layer and
Retrieve. Whether enough plots pair with shots is not known from the configuration; the editor shows it, and
execution fails as above.

## Editor

`SectionSelection` offers the type; `gediCalibratedSection.jsx` holds the plot table and value/date columns (loaded as
`EETableSection` loads them), the GEDI date range and predictors with their transforms, and an Advanced section for
shot filters, matching rules and the footprint count. **Calibrate** runs steps 1-3 for the draft through
`POST /api/gee/regression/gediCalibration` (`modules/gee/src/jobs/ee/regression/gediCalibration.js`), and the section
shows the diagnostics, flagging collinear predictors and coefficients with |t| below 2 as Bullock screens them. A
calibration already configured is calibrated once its editor opens. Apply is held until a calibration with enough
pairs has returned for the current draft - the footprint count aside, which the fit does not depend on; a draft
changed meanwhile shows the calibration as stale and takes none of it. Diagnostics are not saved.

Not built yet: the exported image does not carry the calibration's diagnostics as properties. Image properties are
evaluated with the image, so they must be set on the export path only, not on every map tile request.

## Verification

- Shared: `GEDI_CALIBRATED` counts as training data with a plot table, value column and predictor, and not without;
  the plot table and forest mask are required sources; a Regression reusing one is judged for missing features.
- EE: a Regression trains on the footprints of each calibration beside its stored points, and one reusing it samples
  them, over fakes (`modules/gee/test/ee/regression/calibratedTrainingData.test.js`). Pairing, the fit and footprint
  values are checked live (`modules/gee/verify/regressionGediCalibration.mjs`): synthetic plots at GEDI shots, valued by
  Bullock's model, fitted against plain-JavaScript least squares of the same pairs.
- GUI: Apply held until diagnostics for the current draft return; a draft changed while they load; Cancel.

## Open questions

- Bullock also excluded shots disturbed according to CODED (Continuous Degradation Detection), which has no global
  product in Earth Engine, and required plot and shot in the same patch of the national forest mask. The proposal
  approximates them with Hansen loss and an optional mask both must fall in; same-patch matching is deferred.
- Bullock added ten zero-biomass plots in disturbed forest to the calibration; such plots belong in the user's table.
- Footprint sampling is a cluster sample over the area; stratifying by a land cover map may suit sparse forest better,
  and Pascual et al. restricted prediction to a forest extent.
- Footprints are predicted however far their metrics lie outside the plots': on synthetic Paraguay plots, a tall
  canopy footprint was predicted at about 1000 Mg/ha. GEDI L4A flags such predictions (`predictor_limit_flag`); the
  calibration could leave them out, or clamp them to the range the plots cover.
