# Radar Mosaic

Composites Sentinel-1 or ALOS-2 imagery over an area of interest as the observation closest to a target date or
as statistics and a harmonic fit over a period.

## Inputs

The area of interest (`aoi`) is the one external reference. `dates` chooses the configuration: a stated `targetDate`
makes a point in time, whatever period is also stated, and anything else is a time scan over `fromDate` to
`toDate`. The dates panel writes one shape or the other. No date is validated: a recipe stating none is described as
a time scan and refused when run. `options` configures the collection: orbits, geometric correction, speckle
filtering, outlier removal, border masking and the minimum number of observations.

Sources (`sources.sensor`) selects one sensor. Existing recipes without a source use Sentinel-1. ALOS-2 uses
terrain-flattened ScanSAR imagery, so geometric correction and the Sentinel-1 border and incidence-angle masks
do not apply. Both sensors support orbit selection, speckle filtering and outlier removal.

A target date supplies each missing bound independently. ALOS-2 searches up to 60 calendar days on either side of
the target, including the last day, with or without outlier removal. Sentinel-1 searches ±30 days with
`outlierRemoval: 'NONE'` (the execution default) or ±183 days with outlier removal enabled. New GUI recipes select
`MODERATE`. An explicit `fromDate` or `toDate` wins for that side, even alongside a target date. A time scan
uses the stated bounds. The collection reads explicit date bounds with the end excluded.

This rule also governs BAYTS first/last radar observations, which force `NONE`, and Change Alerts' latest radar
mosaics, which retain their effective outlier-removal setting. BAYTS Historical and Change Alerts' radar time scans
retain their explicit periods; BAYTS' alert-scoring collection has its own explicit monitoring interval.

The corrected `NONE` window replaces the previous accidental ±183-day window. Recomputing an existing recipe with
`NONE` or an omitted setting can therefore change contributing observations, masks or values wherever a bound is
target-derived, including the reused map products. Saved models and user dates are not migrated; fully explicit
intervals and wider-window modes retain their behavior.

## Output

Each configuration declares its bands in `lib/js/shared/src/recipe/type/radarMosaic.js` (see the
[output contract](../design/recipes/output-products.md#declaration-and-description)), all scalar and
without encoding:

| Configuration | Bands, in order | Pyramiding |
| --- | --- | --- |
| Point in time | `VV`, `VH`, `ratio_VV_VH`, `orbit`, `dayOfYear`, `daysFromTarget` | `orbit` mode; `dayOfYear`, `daysFromTarget` sample; the rest mean |
| Time scan | `VV_min`, `VV_max`, `VV_mean`, `VV_std`, `VV_med`, the same for VH, `ratio_VV_med_VH_med`, `VV_cv`, `VH_cv`, `NDCV`, `orbit`, then `_phase`, `_amp`, `_res`, `_const` and `_t` for VV and then VH | `orbit` mode; both `_phase` bands sample; the rest mean |

The table uses Sentinel-1 names. ALOS-2 uses `HH` and `HV` in place of `VV` and `VH` throughout, including
ratios, statistics, and harmonics. Its default Retrieve scale is 25 m. ALOS-2 computes the coefficient of variation
from linear backscatter and reports it in dB. `NDCV` uses the two coefficients before conversion to dB.

`_const` and `_t` are the harmonic fit's intercept and its slope per year. A point in time holds the orbit and date of
the observation it took, as whole numbers; a time scan's `orbit` is the most common orbit, stored as a float.

The catalogue is the configuration's declared list whatever a request selects. Asked for no bands, or an empty
selection, Earth Engine returns the declared bands in that order; a selection returns exactly the bands selected, in
the order selected. Execution computes harmonics only for the polarisations a selection needs, so a point in time
asked for nothing computes none. Bands used to construct the output - `angle`, `quality`, `unixTimeDays` and the
per-image harmonic terms - are not declared, and an explicit producer request for one still builds.

The GUI sets cursor precision and ranges and groups the bands for Retrieve. That is presentation only. BAYTS' radar
observation and Change Alerts' radar collection mosaics are declared products delegating to this declaration. A
Sentinel-1 collection's measures for temporal consumers - CCDC, time series, charts - are a separate contract
(`lib/js/shared/src/recipe/radar/collectionMeasures.js`).

Known limitations and follow-ups are tracked in the [workplan](../design/workplan.md#radar-mosaic).

## Verification

- `modules/gee/test/jobs/ee/radar/mosaicBands.test.js`: configuration-dependent catalogue.
- `modules/gee/test/jobs/ee/radar/mosaicDates.test.js`: dates passed to collection construction, execution defaults,
  independent bound precedence, time scans and reused BAYTS/Change Alerts products.
- `modules/gui/test/app/home/body/process/recipe/outputs/modelDerivedOutput.test.js`: declaration, presentation,
  Retrieve and delegated BAYTS/Change Alerts views.
- [Radar live probe](../../modules/gee/verify/README.md): both schemas/defaults, selection order, harmonic
  subsets, missing-date refusal and native-grid value/mask equivalence with/without harmonic construction.
