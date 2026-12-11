# Class Change

Compares two classified images, each a recipe or an asset, and labels every pixel with the transition between its
class in the first and its class in the second.

## Inputs

Each image is configured with its class band and a legend of its classes (`fromImage`, `toImage`). The legend
entries start from the categorical style of the selected band and may be edited, including their order. The source
band list saved at selection is a snapshot and is not evidence of what the source holds now.

The output read judges both images (`changeImageRequirements.js`, shared with Index Change, which also judges a
configured error band): a class band the source's current description no longer provides, a recipe whose own read
storage answers is gone or not the user's (404, 403), or an asset its evidence finds missing, marks that image's
toolbar button in one sentence, disables Retrieve and refuses it at submission (`CONFIGURATION_UNMET`, naming the
image), and withdraws previews, here and on other maps. A failed read names the recipe it was about, so only the image
selecting that recipe is marked; the other image's source, still being read or failing for another reason, refuses
nothing of its own - though the output stays blocked. The first failed read ends the others (`recipeClosureLoader.js`),
so where the other image's recipe fails first for another reason, a recipe gone beside it is not known, and neither
image is marked until a later read finds it. A missing recipe further up stays with the recipe that selects it. An
asset found missing beside a recipe found gone marks both images. Repair restores them.

The panel editing an image keeps what was saved through any read of its source - band, legend and band snapshot,
whether the read is pending, fails or answers without the band. A band no longer provided stays selected, offered
beside the bands the source provides and refused beside its field; a recipe gone stays selected as an unavailable
recipe, refused beside its field, as is an asset found missing; another failure to load a recipe says so there. Only a source the user selects is
taken up: its bands become the snapshot; the selected band stays where the new source provides it, and a band is chosen
only where none was. A band the new source lacks is cleared with its legend, quietly - no missing-band error and no
substitute - for the user to choose; no later source fills it until a band is chosen or the source kind starts over. A legend kept with its band still describes the previous source's classes; it is
not regenerated. Switching between Asset and Recipe clears the source and everything read of it quietly and focuses
the selector now shown. A field the draft leaves empty stays neutral until left or interacted with, and Apply stays
held meanwhile; a legend the draft empties says it lacks entries only once the legend says its own error
(`quietWhileEdited`, `recipeFormPanel.jsx`), while a legend saved without entries says so at once. The panel judges
its values by the same rules before they are applied (`outputCandidate.js`); the applied recipe's marks and gates
follow what was applied, and Cancel writes nothing.

Index Change's editor follows the same policy for its change band and optional error band: either is kept where the
new source provides it and otherwise cleared quietly. Its defaults are unchanged where no band was chosen: the FROM
image's band where the source provides it, else the first band, with `<band>_rmse` as the error band where provided. A
band cleared as one the new source lacks is not refilled by a default, not even the FROM image's band; the user chooses
it, and switching source kind starts over. An error band cleared that way is treated as one the user cleared: no
`<band>_rmse` fills it until a change band is chosen.

Execution codes transitions from both legends, so each image needs one with entries (`MISSING_LEGEND`,
`lib/js/shared/src/recipe/type/classChange.js`). An image without one marks its toolbar button ("This image has no
legend"), disables Retrieve and refuses it at submission and in asset exports, withdraws previews, and holds back every
recipe that builds this one's image; the description stays as it is. Its editor says so beside the legend, and the
legend's own required rule holds Apply. A read of the source never replaces a saved legend; choosing another band
starts its legend from that band's categorical style, as before. While the set-up wizard has the image open as its
step, neither its button nor an untouched legend says it yet. The legend's ten-entry limit is an editor rule only.

## Output

Class Change always declares two scalar bands (see the
[output contract](../design/recipes/output-products.md#declaration-and-description)):

- `transition`, exported with `mode` pyramiding;
- `confidence`, exported with `mean` pyramiding.

Confidence is measured from both images' `probability_<class>` bands. Where either image has none, `confidence` is
masked and the minimum-confidence option has no effect; `transition` is computed from the classes either way, and
input masks carry through to both bands.

### Transition codes

From-legend entry `i` to to-legend entry `j` has code `i × (to-legend entries) + j + 1`, in each legend's own entry
order. `classTransitions` (`lib/js/shared/src/recipe/type/classChange.js`) defines this; the GUI labels its legend
with it and execution computes the same codes. Class values are not sorted, so a deliberately ordered legend keeps its
order.

**Compatibility.** Execution previously sorted each legend's values as text, which differs from entry order whenever
the values' text order does (`[2, 10]` sorts as `[10, 2]`). Images computed and assets exported before the
correction carry those codes, and the labels attached to them may name other transitions. Stored results are not
rewritten; recompute or re-export to get codes that match their labels.

### Transition legend

The transition legend (`model.legend`) labels the `transition` codes for the map, exports and recipes reading this one
(`classChange/visualizations.js`); execution never reads it. Every commit keeps it derived, in its own action, whichever
panel commits (`classChange/derivations.js`, an applied derivation). It derives from each image's classes: their
values and labels, in entry order. A class's colour or entry id, the class band, the source and the band snapshot
change no transition, so nothing else of an image rewrites the legend. Neither does opening the recipe, reading its
sources or opening the Legend panel.

Where a commit changes the classes, each transition is coded as above and known by its two classes' values. A
transition is identified where the saved codes are those the classes before the commit give, and neither of its values
repeats in its image's legend. An identified transition keeps its entry's id, label and colour, unless they were their
defaults, which are derived again: `<from> -> <to>` from the current labels, and `defaultColor` of its new code. So a
customised transition follows its classes to a new code as classes are added, removed or reordered. A class whose
value changes is a new class, and a removed class's transitions go with it. Every other transition takes the defaults,
with an id derived from its code and classes, as does every transition of a legend not coded from its classes.

While either image has no classes, the legend is kept as saved. It then describes classes that image no longer holds,
so the commit giving it classes again derives defaults, resetting customisations. A legend missing, or saved empty, is
derived at the next commit. The Legend panel edits labels and colours only; values are locked. This recipe's own
styles of `transition` keep their codes when codes shift, so a shifted code can change what such a style depicts. Older
clients regenerate the whole legend whenever either image changes, discarding customisations.

## Verification

- `lib/js/shared/test/recipe/output/type/changeSelectedBands.test.js` and `output/readiness.test.js`:
  missing bands/legends and downstream holds; `source/recipeClosureLoader.test.js` covers failed reads.
- `modules/gui/test/app/home/body/process/recipe/requirements/changeImageRequirements.test.jsx`: source replacement,
  saved missing choices, unavailable evidence, isolated draft repair, marks and preview/Retrieve recovery.
- `modules/gee/test/jobs/ee/image/classChangeNumbering.test.js` and `modelDerivedOutputBands.test.js`:
  execution/declaration numbering and both output branches.
- `modules/gui/test/app/home/body/process/recipe/classChange/derivations.test.js`: the transition-legend rule.
  `transitionLegend.test.jsx`, beside it: one action per image Apply, nothing written on opening or reading sources,
  Legend Apply, and a draft judged through `committedRecipe` saving as judged.
- [Live confidence probe](../../modules/gee/verify/README.md): transition codes, probabilities, values and masks.
