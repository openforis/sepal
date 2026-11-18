# Regression

Predicts a continuous value at every pixel of its input images - biomass, canopy height, a measured index - from a
classifier trained in regression mode on points of known value.

## Inputs

`inputImagery.images` lists the input images, each a selected recipe or asset with the band sets chosen from it, in
the editor Classification shares. `auxiliaryImagery` adds fixed covariates (latitude, terrain, surface water) that
are not references. `classifier` configures the classifier: random forest, gradient tree boost or CART.

## Training data

`trainingData.dataSets` holds the data sets, each of one type:

| Type | Points | Read when it runs |
| --- | --- | --- |
| `EE_TABLE` | the table's rows, read into `referenceData` (`x`, `y`, `value`) when the data set is applied | no |
| `SAMPLE_IMAGE` | samples of an image or recipe, taken in the editor and stored in `referenceData` | no |
| `RECIPE` | none stored: execution reads another Regression's training data (`getTrainingData$`) | yes |
| `GEDI_CALIBRATED` | none stored: GEDI footprints within the first input image, valued by a model fitted to field plots | yes |

A table or sampled image is not read again when the recipe runs: what `referenceData` stores is what is trained on, and
a data set storing none contributes none. A `RECIPE` data set's points are unknown until execution reads them.

A `GEDI_CALIBRATED` data set calibrates GEDI with field plots as Bullock et al. 2023 do
([design](../design/recipes/regression-gedi-calibration.md)): each plot in its table is paired with the nearest
suitable shot, plot values are fitted to the shots' metrics by ordinary least squares, and at most `footprintCount`
footprints within the recipe's first input image are valued by that fit
(`lib/js/ee/src/regression/gediCalibration.js`). Its plot table and forest mask are sources (`CALIBRATION_SOURCE`). Its
editor calibrates the draft through `POST /api/gee/regression/gediCalibration` and shows the fit; Apply waits for a
calibration of the draft as edited that paired enough plots - a coefficient's worth for each predictor and the
constant, and two. Execution fails, naming the data set, where fewer pair.

## Configuration checks

Execution (`lib/js/ee/src/regression/regression.js`) trains the configured classifier on every data set's points, so a
Regression whose data sets store no point, and read none from another recipe, cannot run. That is a shared configuration
requirement (`NO_TRAINING_DATA`, `lib/js/shared/src/recipe/trainingData.js`), judged by the output read like every
readiness finding ([Execution readiness](../design/recipes/source-resolution.md#execution-readiness)):

- the TRN button is marked as unfinished (amber), saying "Add a training data set." - once its wizard reaches Training
  data, at once for a Regression already set up, and again whenever its last data set is removed;
- the layer is not drawn, here or on another map, and Retrieve is held and refused at submission;
- a recipe whose image builds the Regression - a Remapping or Masking of its predictions - is held the same way, naming
  the Regression, though its own description reads nothing of it;
- the asset export refuses it: `Recipe X cannot run: NO_TRAINING_DATA`.

Applying a data set that stores points, reads them from another recipe, or calibrates GEDI with a plot table, a value
column and a predictor, clears all of these. A calibration holding settings execution cannot use - an unknown or
repeated predictor, a transform not offered, a sensitivity outside 0 to 1, a distance, elevation difference or
footprint count that is not positive - holds the layer and Retrieve as well (`INVALID_GEDI_CALIBRATION`), said in
Training data, for the Regression and for one reusing its training data. Input imagery is
judged by the shared input rule: a Regression listing no input image cannot run, and its IMG button is marked as
unfinished, saying "Please add at least one image.", once its wizard has moved on from it, or at once for a Regression
already set up. The Regression stays
described meanwhile: its single band is known from its declaration.

The data set editor keeps its own draft rules - a name, a table and value column or an image to sample, and reference
data - and holds Apply until they are met. A table chosen while the rows of the one before it load takes none of them:
Apply waits for the chosen table's rows. A data set being edited changes nothing applied until it is applied, and
Cancel leaves the recipe as saved. The data set list holds Apply while it lists none.

Not checked: whether training succeeds - how many points there are, whether their values vary, whether they survive the
inputs' masks or lie within the imagery's footprint - and what a `RECIPE` data set reads.

## Output

Declared in `lib/js/shared/src/recipe/type/regression.js`: one scalar band, `regression`, averaged into coarser pyramid
levels. No encoding is declared: the prediction measures whatever the training values measure. It is described once
the input images are, and refused where a band set selects what an input does not provide (`bandSets.js`).

Known limitations and follow-ups are tracked in the [workplan](../design/workplan.md#regression).

## Verification

- `lib/js/shared/test/recipe/output/type/regression.test.js`: training presence, classifiers and downstream repair.
- `modules/gui/src/app/home/body/process/recipe/regression/trainingDataReadiness.test.jsx`: TRN/layer/Retrieve
  agreement, empty data, draft Apply/Cancel and a table changed while its rows load.
- `modules/gee/test/jobs/task/export/imageAssetExport.test.js`: direct/downstream refusal and export after repair.
- `modules/gui/src/app/home/body/process/recipe/regression/gediCalibration.test.jsx`: the calibration editor's Apply,
  a draft edited or answered late, Cancel, and invalid settings held in Training data.
- `modules/gee/test/ee/regression/calibratedTrainingData.test.js`: calibrated footprints trained on and reused.
- `modules/gee/verify/regressionGediCalibration.mjs` (live): pairing, the fit against plain-JavaScript least squares,
  footprint values and the too-few-pairs failure.
These establish readiness, not statistical adequacy or successful training on arbitrary inputs.
