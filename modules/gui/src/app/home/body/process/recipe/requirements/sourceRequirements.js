import _ from 'lodash'

import {CYCLIC, discoverProvider, FOUND, MALFORMED, NOT_A_SOURCE, UNRESOLVED} from '#sepal/recipe/capability/discoverProvider'
import {NOT_READY, PIXEL_SEGMENTS} from '#sepal/recipe/output/readiness'
import {NEEDS_EVIDENCE, SUPPORTED, UNSUPPORTED} from '#sepal/recipe/requirement/verdict'
import {VALID} from '#sepal/recipe/source/dependencyValidity'
import {directSourceEdges} from '#sepal/recipe/source/directSources'

import {getRecipeType} from '../../recipeTypeRegistry'
import {
    assetAuthority,
    assetEvidenceOfState,
    CURRENT as ASSET_CURRENT,
    EXPIRED as ASSET_EXPIRED,
    isDefinitiveFailure,
    WAITING as ASSET_WAITING
} from '../../sourceRuntime/assetEvidence'
import {expiredDependencyEvidence, publishedDependencyEvidence} from '../../sourceRuntime/calculationEvidence'
import {FAILED, PENDING} from '../../sourceRuntime/evidenceRegistry'
import {recordStalenessOfState} from '../../sourceRuntime/recordCurrency'
import {evidenceSession, outdatedBasis} from '../../sourceRuntime/sourceEvidenceBasis'
import {buildMapDependencyGraph} from '../outputs/mapDependencyGraph'
import {
    ASSET_UNAVAILABLE,
    IMAGE_OUTPUT,
    INVALID as OUTPUT_INVALID,
    NEEDS_EVIDENCE as OUTPUT_PENDING,
    readPhysicalOutputOf,
    READY as OUTPUT_READY,
    UNAVAILABLE as OUTPUT_UNAVAILABLE
} from '../outputs/recipeOutput'
import {OBSERVED, sourceEdgeOf, sourceKeyOf} from '../sources/sourceEvidence'
import {establishesOwnDefect} from './referenceFindings'

// Whether the sources a recipe selects meet what its type declares it needs of them, as the session stands: pure and
// synchronous, starting nothing. A recipe type declares `sourceRequirements`:
//
//   {role, section: {id, label, input}, requirement, parameters: recipe => ({...}), operations, providerOperations,
//    requiredForSelection, advise}
//
// `role` names the selection by the edge the recipe already declares (directSources), and `section` the form panel the
// requirement belongs to: its id names the panel, which edits the model at that id - the section that selects the
// source where its edge lies there, otherwise one configuring something that depends on it - one section object,
// shared by every requirement in it. The section's `input`,
// where it has one, is a function of the panel's form values naming the form input - not a model location - that
// shows what the section's requirements find (recipeFormPanel.jsx), given the diagnosis of the edit's refusal, where
// there is one, for a section whose input depends on which setting it concerns - null for one it names none; a section
// without one shows it only on its toolbar button. `advise` names the other sections whose status says, in one aggregate advisory, that this
// requirement is not met (selectedSourceStatus.js); none acquire one otherwise. `requirement` is a shared
// pure requirement (lib/js/shared/src/recipe/requirement) as the GUI reads it: {id, capability, evaluate(facts,
// parameters), describe(diagnostic)}, `capability` being the GUI side of the capability it is over - {capability,
// label, evidenceAsset(provider), factsOf(observed, assetId)} - and `describe` what its diagnoses mean, as {message,
// details}. `operations` names the Earth Engine requests that need it met: an output product's name, or PIXEL_SEGMENTS
// for the segments a pixel chart reads. `providerOperations` names those that only resolve the selection through its
// provider chain: they are refused where that chain is, and held only while its records are being read - nothing the
// requirement judges of the facts is asked of them. A request for anything else is not held. A requirement the selection
// need not meet to be applied (`requiredForSelection: false`) still gates its operations.
//
// Everything about whether evidence can be trusted is here. Each read answers its verdict (`SUPPORTED`, `UNSUPPORTED`,
// `NEEDS_EVIDENCE`) apart from the state of the evidence that verdict needs:
//
//   UNCHECKED    nothing has taken up the selection as the session holds it now: nothing watches the recipe's evidence,
//                the observation reads another source or only its records, or credentials, records, selections,
//                refreshes or tokens moved past the basis its evidence was read on
//   CHECKING     the owner is reading it - its evidence is not yet the answer of the observation its live basis belongs
//                to - or what was read awaits the authority of the asset that establishes it
//   CHECKED      current evidence was read, or the verdict needs none
//   UNAVAILABLE  the read failed, or the asset that establishes it is missing, unreadable or failing
//   EXPIRED      that asset's metadata outlived its authority
//
// The owner is the observation the source runtime keeps the recipe's evidence current by while anything watches it
// (`evidenceOwnerOf`, evidenceRegistry.js): its live basis from the runtime, its accepted evidence from the recipe
// (`ui.sourceEvidence`). Evidence counts for a selection only while the live basis passes the owner's own rule
// (sourceEvidenceBasis.js) for that selection against the session now - a basis taken for another source does not - and
// was published by the observation that basis belongs to. Only the asset that establishes the capability (`evidenceAsset`) must be authorized (assetEvidence.js):
// an unchanged token says nothing through a known mutation, an expired check or a failing one, while a mask or an AOI
// failing says nothing about it.
//
// A selection whose configured chain cannot lead to the capability is refused from the held records alone, with no
// owner; one not made at all is refused as missing. Where the session does not hold the chain's records, whether it can
// lead there is known once the owner has read them (`providerChain`): checking while it reads them, unavailable if it could not.
//
// A type may also declare requirements over its own configuration, judged from facts the recipe itself holds:
//
//   {id, section, requirement, localFacts: (recipe, dependencyEvidence) => facts, items: facts => [...], parameters,
//    operations, editor}
//
// `localFacts` supplies the facts in place of a role and its evidence, so such a read is CHECKED and selects nothing -
// unless the facts include the current evidence of a dependency the type declares, which the source runtime acquires
// and publishes on the recipe (calculationEvidence.js): `dependencyEvidence(id)` is that evidence as it stands when it is
// read, expired once it is older than Retrieve's authority. `acquisition(facts)` then says its state (CHECKING,
// UNAVAILABLE, EXPIRED, UNCHECKED), the verdict waiting until it is CHECKED and the operations it holds held as a source
// requirement's are; `requirement` is {id, evaluate(facts, parameters), describe(diagnostic)}. Where the facts concern several items
// of a section - the calculations of a list, say - `items` enumerates them: [{id, path, label, facts, prerequisites}],
// `id` stable across edits, `path` where the item lies in the model, and
// `prerequisites` the reads it depends on, [{declaration, item}] by declaration id and item id. Without `items` the
// facts are judged once, for the section, depending on the reads `prerequisites(facts)` names.
//
// A local read keeps its own verdict (`ownVerdict`) apart from its effective one (`verdict`): a read met itself, whose
// prerequisites are not all met - or not read at all - is UNSUPPORTED (`PREREQUISITE_UNMET`), and a read that is not
// keeps its own diagnosis. `unmetPrerequisites` names them either way, with the section each lies in, so what a
// prerequisite's own read says need not be repeated, while the operations it holds stay held. Evidence acquisition never
// reads these. They judge the configuration applied, and, where they name the form panel editing their section as their
// `editor` - {panel, input, blocksApply} - its values before they are applied too (localCandidate.js).
//
// And requirements over its configuration that its own output read judges - what the type's shared declaration refuses
// its configuration for, over what its sources are described to provide:
//
//   {id, section, requirement: {id, describe}, outputDiagnostics: {codes, itemOf}, editor, summary, operations,
//    toolbarMark, incomplete}
//
// `codes` are the refusals of the recipe's IMAGE_OUTPUT it states. `references`, where a declaration names any, are the
// roles of the recipe's own declared edges whose source is found gone: the recipe the edge names, where its own read is
// answered not there, or not the user's (404, 403) - the read's failure names the recipe it was about, so a sibling
// still being read, or failing otherwise, is not taken for it - or the asset it names, where the asset's evidence finds
// it missing (assetEvidence.js). The finding is the edge's own, located at the edge; one further up the closure stays
// with the recipe whose edge it is. A declaration naming none reads no such finding. `itemOf(diagnostic, recipe, {recipeNames})` is the item of the section each is about - {id, path, label}, as a local item, and whatever `describe` needs of it - or null.
// Each item a refusal this recipe owns is about is read as a local read is, unmet, its diagnosis `{code: id,
// diagnostics, item}` for `describe`, and its section says them all in `summary(reads)` where it is given
// (selectedSourceStatus.js); nothing is read of what the output read has not established, pending or failed: the
// refusal is the evidence, and the output read
// acquires it (recipeOutput.js), whatever these say of the operations waiting on it. `editor` - {panel, input,
// candidate(recipe, model)}, `input` the name of the panel's form input or a function of a finding and the panel's values
// naming one, with `describe(findings, values)` - binds the panel editing one item, judged before it is applied by the same refusals of
// the recipe its candidate builds from that item alone (outputCandidate.js). The output read lies below this: it never
// asks what these say. `incomplete: true` says that what the declaration finds is set-up not yet done rather than
// something wrong, as a local requirement's diagnostic does (selectedSourceStatus.js). `toolbarMark: false` is
// presentation alone: what the declaration finds holds its operations and is said wherever they are held, but its
// section's toolbar button does not say it (selectedSourceStatus.js), while what other declarations of the section find
// still does. `wizardStepMark: false` is the same while a set-up wizard
// has the section open as its step - where the panel's own form says what is missing - and no longer once it is not;
// meanwhile its `editor` says it only beside an input already saying its own error (recipeFormPanel.jsx).
//
// A presentation-only declaration may name `outputDiagnostics.upstreamReferences`: the roles whose directly
// referenced recipes need attention according to confirmed readiness findings. Each reported recipe path's first
// hop is matched to the recipe's declared edges, and `itemOf` receives that edge's path and reference, the origins and
// the findings routed through it. The original diagnosis remains upstream. Such a declaration has no operations and no
// editor binding: it marks the reference without changing gates, acquisition or draft validity. Nothing is read for it
// without a located finding.
//
// Where that read holds no refusal a declaration states but is no description either - still being read, unreadable,
// refused for something else, or over dependencies known unsound - one read without an item says so for the
// declaration (`outputState`): it holds the declaration's operations as the output read does, waiting while it is
// read, and marks nothing, no selection being known wrong. Refused by a recipe further up the closure, it names that
// recipe (`refusedBy`), whose own sections say why; reference feedback can separately mark the input that selects it.
// Refused for what another declaration locates at an item, it is not
// read where those items hold every operation it would hold. A declaration with `outputState: false` is read only for the
// refusals it states: what else holds the output is said, and held, by the type's other declarations or by the output read
// itself, not in its section. What an observed input establishes is known once the work
// observing it settles, which waits for every observation it requested: until its siblings answer or fail, its finding
// is not shown, and the operations wait. The reads of a recipe are reused while its output read
// says the same, so every consumer shares them.

export {NEEDS_EVIDENCE, SUPPORTED, UNSUPPORTED}

export const UNCHECKED = 'UNCHECKED'
export const CHECKING = 'CHECKING'
export const CHECKED = 'CHECKED'
export const UNAVAILABLE = 'UNAVAILABLE'
export const EXPIRED = 'EXPIRED'

export const MISSING_SOURCE = 'MISSING_SOURCE'
export const NOT_A_PRODUCER = 'NOT_A_PRODUCER'
export const UNFILLED_ROLE = 'UNFILLED_ROLE'
export const CYCLIC_SOURCE = 'CYCLIC_SOURCE'

// What Retrieve is told when a requirement is not known to be met: {wait, code, section}.
export const SOURCE_MISSING = 'SOURCE_MISSING'
export const SOURCE_PENDING = 'SOURCE_PENDING'
export const SOURCE_UNCHECKED = 'SOURCE_UNCHECKED'
export const SOURCE_UNAVAILABLE = 'SOURCE_UNAVAILABLE'
export const SOURCE_EXPIRED = 'SOURCE_EXPIRED'
export const SOURCE_UNSUITABLE = 'SOURCE_UNSUITABLE'
// What Retrieve is told when a requirement over the recipe's own configuration is not met.
export const CONFIGURATION_UNMET = 'CONFIGURATION_UNMET'

export const PREREQUISITE_UNMET = 'PREREQUISITE_UNMET'

// The operation of reading the segments at a pixel, as a segment chart does (#sepal/recipe/output/readiness).
export {PIXEL_SEGMENTS}

// {declaration, selected, acquisition, providerChain, verdict, assetId?, missing?} for each requirement the recipe's type declares.
// Local reads, in their declaration's place, are {declaration, local: true, item, acquisition, providerChain, ownVerdict,
// verdict, unmetPrerequisites}, and so are the reads of requirements its output read judges, with `output: true`. Those
// are read from the answers the source runtime holds (`heldFor`), which a type declaring them requires. The type is
// looked up by `recipeTypeOf`: the application's catalog, unless the caller holds its own.
export const readSourceRequirements = ({recipeTypeOf = getRecipeType, ...question}) =>
    readSourceRequirementsOf(question, recipeTypeOf(question.recipe.type))

export const readSourceRequirementsOf = ({state, recipe, evidenceOwnerOf, heldFor, now}, type) => {
    const declarations = sourceRequirementsOf(type)
    const local = localReads(recipe, declarations, now)
    const output = outputReadsOfState({state, recipe, heldFor}, type)
    // Without a requirement over a selected source, the reads are the recipe's local and output reads alone, each
    // reused while unchanged, and so is their list.
    if (!declarations.some(({role}) => role)) {
        const previous = OWN_READS.get(recipe)
        if (previous?.local === local && previous.output === output) {
            return previous.reads
        }
        const reads = [
            ...declarations.flatMap(declaration => [...local, ...output].filter(read => read.declaration === declaration)),
            ...undeclared(output)
        ]
        OWN_READS.set(recipe, {local, output, reads})
        return reads
    }
    return [
        ...declarations.flatMap(declaration => {
            if (isLocal(declaration)) {
                return local.filter(read => read.declaration === declaration)
            }
            if (isOutput(declaration)) {
                return output.filter(read => read.declaration === declaration)
            }
            return [readSourceRequirement({state, recipe, declaration, evidenceOwner: evidenceOwnerOf?.(recipe.id), now})]
        }),
        ...undeclared(output)
    ]
}

// What holds a recipe's image where nothing its type declares does: a finding that keeps it from running, which every
// type's output read judges (#sepal/recipe/output/readiness), whatever its type declares to explain it. It marks
// nothing, and names the recipe further up whose finding it is, where it is one. Pending or unavailable evidence is not
// it: the output itself does not hold the action that would start watching it.
export const OUTPUT_READINESS = {
    id: 'OUTPUT_READINESS',
    section: {id: 'output', label: 'process.requirement.output'},
    requirement: {id: 'OUTPUT_READINESS'},
    outputDiagnostics: {codes: [], itemOf: () => null},
    operations: [IMAGE_OUTPUT]
}

const undeclared = reads => reads.filter(read => read.declaration === OUTPUT_READINESS)

// Whether a type declares requirements its recipes' output read judges.
export const isJudgedByOutput = (type, recipeTypeOf = getRecipeType) =>
    (recipeTypeOf(type)?.sourceRequirements || []).some(isOutput)

// The reads of the requirements the recipe's output read judges, from that read: one for each item a refusal it owns,
// of a code a declaration states, is about. What keeps the output from running is judged alike: a finding of readiness
// is a refusal of the operations over it (#sepal/recipe/output/readiness).
export const readOutputRequirements = ({recipe, output, recipeNames = NO_NAMES, recipeTypeOf = getRecipeType}) =>
    outputReads({recipe, output, recipeNames, declarations: sourceRequirementsOf(recipeTypeOf(recipe.type))})

const outputReads = ({recipe, output, recipeNames, declarations}) => {
    const said = {
        status: output.status,
        validity: output.dependencyValidity?.status || null,
        validityDiagnostics: output.dependencyValidity?.diagnostics || NO_DIAGNOSTICS,
        errorStatus: output.error?.status ?? null,
        errorRecipe: output.error?.recipeId ?? null,
        diagnostics: output.diagnostics || NO_DIAGNOSTICS,
        readiness: output.readiness?.status || null,
        findings: output.readiness?.findings || NO_DIAGNOSTICS
    }
    const byNames = OUTPUT_READS.get(recipe) || new WeakMap()
    OUTPUT_READS.set(recipe, byNames)
    const previous = byNames.get(recipeNames)
    if (previous && previous.declarations === declarations && previous.status === said.status && previous.validity === said.validity
        && previous.errorStatus === said.errorStatus && previous.errorRecipe === said.errorRecipe
        && previous.readiness === said.readiness
        && _.isEqual(previous.diagnostics, said.diagnostics)
        && _.isEqual(previous.findings, said.findings)
        && _.isEqual(previous.validityDiagnostics, said.validityDiagnostics)) {
        return previous.reads
    }
    const reads = heldUnlessDeclared(locatedRefusals(declarations.filter(isOutput)
        .flatMap(declaration => readOutputDeclaration({recipe, output, recipeNames, declaration}))), output)
    byNames.set(recipeNames, {...said, declarations, reads})
    return reads
}

// A refusal one of the recipe's declarations locates at an item is said there, and holds the operations there: another,
// finding nothing of its own, does not hold them again as refused for something else - where, and only where, the
// located reads hold every operation it would hold, by the gate each operation asks (reasonFor). A generic read waiting
// or unavailable is never one.
const locatedRefusals = reads => {
    const located = reads.filter(({item}) => item)
    return located.length
        ? reads.filter(read => !(read.outputState && read.acquisition === CHECKED && heldByAll(located, read)))
        : reads
}

// A finding keeping the image from running holds it, though no read declared does.
const heldUnlessDeclared = (reads, output) => {
    if (output.readiness?.status !== NOT_READY || reads.some(read => reasonFor(read, IMAGE_OUTPUT))) {
        return reads
    }
    const held = outputStateRead(OUTPUT_READINESS, output)
    return held ? [...reads, held] : reads
}

const heldByAll = (located, read) => {
    const {operations = [], providerOperations = []} = read.declaration
    return [...operations, ...providerOperations]
        .filter(operation => reasonFor(read, operation))
        .every(operation => located.some(other => reasonFor(other, operation)))
}

// By recipe, then by the names they were read with: a Retrieve reading without names and a toolbar with them keep
// their own.
const OUTPUT_READS = new WeakMap()

const OWN_READS = new WeakMap()

const NO_NAMES = Object.freeze({})

const NO_READS = Object.freeze([])

const NO_DIAGNOSTICS = Object.freeze([])

// One list for every type declaring none, so reads cached by their declarations stay cached for such a type.
const NO_DECLARATIONS = Object.freeze([])

export const sourceRequirementsOf = type => type?.sourceRequirements || NO_DECLARATIONS

// The same, over the recipe's IMAGE_OUTPUT as the session and the runtime answer it now - asked to explain a refusal
// (recipeOutput.js), so a refusal the session establishes alone still has what it does not hold read: one input found
// lacking a band never keeps another's description from being read, and judged.
export const readOutputRequirementsOfState = ({recipeTypeOf = getRecipeType, ...question}) =>
    outputReadsOfState(question, recipeTypeOf(question.recipe.type))

const outputReadsOfState = ({state, recipe, heldFor}, type) => {
    const declarations = sourceRequirementsOf(type)
    // Whatever its type declares, its image is held by what keeps it from running - judged from the runtime's answers.
    if (!heldFor && !declarations.some(isOutput)) {
        return NO_READS
    }
    if (!heldFor) {
        throw new Error(`Requirements of ${recipe.type} are judged by its output read, which needs the runtime's answers (heldFor)`)
    }
    const loadedRecipes = state.process?.loadedRecipes || {}
    const output = readPhysicalOutputOf({
        recipe,
        product: {name: IMAGE_OUTPUT},
        graph: buildMapDependencyGraph({recipe, loadedRecipes}),
        heldFor,
        currency: recordStalenessOfState(state),
        assetEvidence: assetEvidenceOfState(state),
        explain: true
    }, type)
    return outputReads({recipe, output, recipeNames: recipeNamesOf(state), declarations})
}

// Why the requirements the recipe's output read judges refuse an operation, from what that read establishes of an item:
// as configurationGate.
export const outputRequirementGate = ({recipe, output, operation, declarations}) => {
    const read = outputReads({recipe, output, recipeNames: NO_NAMES, declarations}).find(read => read.item && reasonFor(read, operation))
    return read
        ? {...reasonOf(read), section: read.declaration.section.label, withdraw: true}
        : null
}

// The reads of the requirements over the recipe's own configuration alone, at `now`: they need nothing of the session.
export const readLocalRequirements = (recipe, now = Date.now(), recipeTypeOf = getRecipeType) =>
    localReads(recipe, sourceRequirementsOf(recipeTypeOf(recipe.type)), now)

// Read once for the declarations they were read by: a recipe read by another catalog's is read again.
const localReads = (recipe, declarations, now = Date.now()) => {
    const expired = expiredDependencyEvidence(recipe, now)
    const cached = LOCAL_READS.get(recipe)
    if (cached?.expired !== expired || cached.declarations !== declarations) {
        const dependencyEvidence = dependency => publishedDependencyEvidence(recipe, dependency, now)
        const reads = withPrerequisites(declarations.filter(isLocal)
            .flatMap(declaration => readLocal(recipe, declaration, dependencyEvidence)))
        LOCAL_READS.set(recipe, {expired, declarations, reads})
    }
    return LOCAL_READS.get(recipe).reads
}

// The identity of a local read: its declaration's id and its item's.
export const readKey = ({declaration, item}) => keyOf(declaration.id, item?.id)

// Whether a new Earth Engine request for an operation over the recipe may start now: null when it may, otherwise
// {wait, withdraw, code, section, read} - `read` the requirement's read behind it, as far as the operation is held to it. While a requirement is not known to be met nothing new is requested, and what is
// already drawn stays - checking is no reason to change it. A source found missing or unsuitable, or a configuration
// found not to meet its requirements, also withdraws it. Blocks come before waits, and nothing an owner is not reading
// is waited for: no reader can say whether anything will.
// Wherever the recipe is shown, the consumer requesting the operation watches the evidence it needs (sourceRuntime.js),
// so what is held is being read.
export const requestGate = ({state, recipe, operation, evidenceOwnerOf, heldFor, now, recipeTypeOf}) =>
    requestGateOf(readSourceRequirements({state, recipe, evidenceOwnerOf, heldFor, now, recipeTypeOf}), operation)

// The same, judged from the recipe's reads (readSourceRequirements), for a caller asking more than one question of them.
// A finding withdraws it whatever another requirement is still to establish. A refusal a requirement states - local,
// located or of a selected source - is the reason where it holds the operation: the output read refused, said for a
// declaration that found nothing of its own (`outputState`), is the reason only where none does, for that operation.
export const requestGateOf = (reads, operation) => {
    const reasons = reasonsIn(reads, operation)
        .map(reason => ({...reason, withdraw: WITHDRAWING.includes(reason.code)}))
    const stated = reasons.some(({read}) => !read.outputState && read.verdict.status === UNSUPPORTED)
    const given = stated
        ? reasons.filter(({read}) => !(read.outputState && read.acquisition === CHECKED))
        : reasons
    return given.find(({withdraw}) => withdraw) || firstReason(given)
}

// Why the recipe's own configuration refuses an operation, if it does: {wait, withdraw, code, section, read}, decided
// from the recipe alone, whatever its sources or its output read as.
export const configurationGate = ({recipe, operation, now, declarations = sourceRequirementsOf(getRecipeType(recipe.type))}) => {
    const read = localReads(recipe, declarations, now).find(read => reasonFor(read, operation))
    return read
        ? {...reasonOf(read), section: read.declaration.section.label, withdraw: true}
        : null
}

// What the requirement an operation over the recipe is held to establishes, where it is met - the measures a segment
// chart can plot, say: its SUPPORTED verdict, or null.
export const establishedFor = ({state, recipe, operation, evidenceOwnerOf, heldFor, now, recipeTypeOf}) =>
    establishedIn(readSourceRequirements({state, recipe, evidenceOwnerOf, heldFor, now, recipeTypeOf}), operation)

// The same, judged from the recipe's reads (readSourceRequirements).
export const establishedIn = (reads, operation) => {
    const read = reads.find(({declaration, local}) => !local && declaration.operations?.includes(operation))
    return read?.verdict.status === SUPPORTED ? read.verdict : null
}

// An operation that needs the requirement met is answered by its whole read. One that only resolves the source through
// its provider chain is refused only where that chain is, and waits only for its records: what the requirement judges
// of the segments is not its concern.
const reasonsIn = (reads, operation) => reads
    .map(read => reasonFor(read, operation))
    .filter(Boolean)
    .map(reason => ({...reason, section: reason.declaration.section.label}))

const reasonFor = (read, operation) => {
    const {declaration, verdict, providerChain} = read
    if (declaration.operations?.includes(operation)) {
        return verdict.status === SUPPORTED ? null : reasonOf(read)
    }
    if (!declaration.providerOperations?.includes(operation)) {
        return null
    }
    if (isProviderRefusal(verdict)) {
        return reasonOf(read)
    }
    return providerChain === CHECKED ? null : reasonOf({...read, acquisition: providerChain, verdict: NEEDS})
}

const WITHDRAWING = [SOURCE_MISSING, SOURCE_UNSUITABLE, CONFIGURATION_UNMET]

const reasonOf = read => ({...retrieveReason(read), declaration: read.declaration, read})

const firstReason = reasons => reasons.find(({wait}) => !wait) || reasons[0] || null

const isProviderRefusal = verdict =>
    verdict.status === UNSUPPORTED && PROVIDER_REFUSALS.includes(verdict.diagnostic.code)

const PROVIDER_REFUSALS = [MISSING_SOURCE, NOT_A_PRODUCER, UNFILLED_ROLE, CYCLIC_SOURCE]

const readSourceRequirement = ({state, recipe, declaration, evidenceOwner, now}) => {
    const edge = sourceEdgeOf(recipe, declaration.role)
    const selected = edge?.reference || null
    const selects = edge?.path[1] === declaration.section.id
    if (!selected) {
        return {declaration, selected, selects, acquisition: CHECKED, providerChain: CHECKED, verdict: unsupported({code: MISSING_SOURCE})}
    }
    const {capability} = declaration.requirement
    const session = {...evidenceSession(state), now}
    const discovery = discoverProvider(selected, new Map(Object.entries(session.loadedRecipes)), capability.capability)
    if (discovery.status !== FOUND && discovery.status !== UNRESOLVED) {
        return {declaration, selected, selects, acquisition: CHECKED, providerChain: CHECKED, verdict: unsupported(discoveryDiagnostic(discovery, selected))}
    }
    const owner = evidenceOwner && !outdatedBasis(evidenceOwner.basis, {recipe, sourceKey: sourceKeyOf(selected), session})
        ? evidenceOwner
        : null
    const providerChain = discovery.status === UNRESOLVED ? chainAcquisition(owner) : CHECKED
    const read = (acquisition, verdict, facts) => ({declaration, selected, selects, acquisition, providerChain, verdict, ...facts})
    if (!owner?.observes) {
        return read(UNCHECKED, NEEDS)
    }
    const observed = recipe.ui?.sourceEvidence
    if (observed?.observationId !== owner.observationId) {
        return read(CHECKING, NEEDS)
    }
    const assetId = discovery.status === FOUND ? capability.evidenceAsset(discovery.provider) : null
    const asset = assetId ? assetAuthorityOf(session.assetEvidence[assetId], now) : null
    if (observed.status !== OBSERVED) {
        return read(UNAVAILABLE, NEEDS, assetId && {assetId, ...asset?.facts})
    }
    if (asset) {
        return read(asset.acquisition, NEEDS, {assetId, ...asset.facts})
    }
    if (discovery.status === UNRESOLVED) {
        return read(UNCHECKED, NEEDS)
    }
    const verdict = declaration.requirement.evaluate(capability.factsOf(observed, assetId), declaration.parameters?.(recipe) || {})
    return verdict.status === NEEDS_EVIDENCE
        ? read(UNCHECKED, NEEDS)
        : read(CHECKED, verdict.status === UNSUPPORTED
            ? unsupported({...verdict.diagnostic, selected, chain: discovery.chain})
            : verdict)
}

const NEEDS = Object.freeze({status: NEEDS_EVIDENCE})

// Where the session does not hold the records the provider chain runs through, what the owner's reading of them says.
const chainAcquisition = owner => {
    if (owner?.records === PENDING) {
        return CHECKING
    }
    return owner?.records === FAILED ? UNAVAILABLE : UNCHECKED
}

const discoveryDiagnostic = ({status, chain, at}, selected) => ({
    code: DISCOVERY_CODES[status] || NOT_A_PRODUCER,
    selected,
    chain,
    ...(at && {at})
})

const DISCOVERY_CODES = {
    [MALFORMED]: UNFILLED_ROLE,
    [CYCLIC]: CYCLIC_SOURCE,
    [NOT_A_SOURCE]: MISSING_SOURCE
}

const retrieveReason = ({local, acquisition, verdict}) => {
    if (local && acquisition === CHECKED) {
        return {wait: false, code: CONFIGURATION_UNMET}
    }
    if (verdict.status === UNSUPPORTED) {
        return {wait: false, code: verdict.diagnostic.code === MISSING_SOURCE ? SOURCE_MISSING : SOURCE_UNSUITABLE}
    }
    return {
        [CHECKING]: {wait: true, code: SOURCE_PENDING},
        [UNAVAILABLE]: {wait: false, code: SOURCE_UNAVAILABLE},
        [EXPIRED]: {wait: false, code: SOURCE_EXPIRED}
    }[acquisition] || {wait: false, code: SOURCE_UNCHECKED}
}

// Null while the asset's metadata authorizes what was read from it.
const assetAuthorityOf = (entry, now) => {
    const authority = assetAuthority(entry, {now})
    if (authority === ASSET_CURRENT) {
        return null
    }
    if (authority === ASSET_WAITING) {
        return {acquisition: CHECKING}
    }
    return authority === ASSET_EXPIRED
        ? {acquisition: EXPIRED}
        : {acquisition: UNAVAILABLE, facts: {missing: isDefinitiveFailure(entry)}}
}

const unsupported = diagnostic => ({status: UNSUPPORTED, diagnostic})

const isLocal = declaration => Boolean(declaration.localFacts)

const isOutput = declaration => Boolean(declaration.outputDiagnostics)

// A refusal this recipe owns, rather than one an upstream recipe does.
const ownedBy = ({recipePath = []}, recipe) => recipePath.length === 1 && recipePath[0] === recipe.id

const readOutputDeclaration = ({recipe, output, recipeNames, declaration}) => {
    const {codes, itemOf, references = [], upstreamReferences = []} = declaration.outputDiagnostics
    const byItem = new Map()
    ;[
        ...findingsOf(output).filter(diagnostic => codes.includes(diagnostic.code) && ownedBy(diagnostic, recipe)),
        ...missingReferences(output, recipe, references),
        ...refusedReferences(output, recipe, upstreamReferences)
    ]
        .forEach(diagnostic => {
            const item = itemOf(diagnostic, recipe, {recipeNames})
            if (item) {
                const entry = byItem.get(item.id) || {item, diagnostics: []}
                entry.diagnostics.push(diagnostic)
                byItem.set(item.id, entry)
            }
        })
    if (!byItem.size) {
        // Reference feedback is presentation alone. It neither waits for evidence nor holds an operation.
        if (upstreamReferences.length || declaration.outputState === false) {
            return []
        }
        const state = outputStateRead(declaration, output)
        return state ? [state] : []
    }
    return [...byItem.values()].map(({item, diagnostics}) => {
        const {id, path, label} = item
        const verdict = unsupported({code: declaration.requirement.id, diagnostics, item, ...declaration.incomplete && {incomplete: true}})
        return {
            declaration,
            local: true,
            output: true,
            item: {id, path, label},
            acquisition: CHECKED,
            providerChain: CHECKED,
            ownVerdict: verdict,
            verdict,
            unmetPrerequisites: []
        }
    })
}

// A confirmed finding's first hop identifies the direct reference; its last identifies the origin. The finding's
// field path belongs to its origin, not this input: use the declared edge's location instead. Read every reported
// route, never an arbitrary first diagnostic. Readiness may visit a shared dependency only once; routes it did not
// report cannot be inferred here. Pending and failed evidence are needs, not readiness findings.
const refusedReferences = (output, recipe, roles) => {
    if (!roles.length) {
        return []
    }
    const refused = new Map()
    ;(output.readiness?.findings || []).forEach(finding => {
        const {recipePath = []} = finding
        if (!Array.isArray(recipePath) || recipePath[0] !== recipe.id || recipePath.length < 2) {
            return
        }
        const reference = recipePath[1]
        const {origins, findings} = refused.get(reference) || {origins: new Set(), findings: []}
        const origin = originOf(finding)
        if (typeof origin === 'string' && origin.trim()) {
            origins.add(origin)
        }
        refused.set(reference, {origins, findings: [...findings, finding]})
    })
    if (!refused.size) {
        return []
    }
    return directSourceEdges(recipe).edges
        .filter(({role, reference}) => roles.includes(role) && reference.type === 'RECIPE_REF' && refused.has(reference.id))
        .map(({role, path, reference}) => {
            const {origins, findings} = refused.get(reference.id)
            return {role, path, reference, origins: [...origins], findings, recipePath: [recipe.id]}
        })
}

// The recipe a finding says is to review: where it is found, where it establishes that recipe unsound by itself, or else
// the recipe referencing it, which cannot use it so - none when that is the recipe reading it, whose own selection it is.
const originOf = finding => {
    const {recipePath} = finding
    const origin = establishesOwnDefect(finding) ? recipePath.at(-1) : recipePath.at(-2)
    return origin === recipePath[0] ? null : origin
}

// The sources the recipe's own edges in the `references` roles name that are found gone, each located at its edge.
const missingReferences = (output, recipe, references) => references.flatMap(role => {
    const edge = sourceEdgeOf(recipe, role)
    const reference = edge?.reference
    if (!reference) {
        return []
    }
    if (reference.type === 'ASSET') {
        return (output?.diagnostics || [])
            .filter(({code, assetId}) => code === ASSET_UNAVAILABLE && assetId === reference.id)
            .map(({code, assetId}) => ({code, assetId, role, path: edge.path, recipePath: [recipe.id]}))
    }
    const failure = output?.error
    return DEFINITIVELY_MISSING.includes(failure?.status) && failure.recipeId === reference.id
        ? (output.dependencyValidity?.diagnostics || []).filter(diagnostic =>
            diagnostic.code === MISSING_SOURCE && diagnostic.role === role && _.isEqual(diagnostic.path, edge.path)
            && _.isEqual(diagnostic.recipePath, [recipe.id, reference.id]))
        : []
})

const DEFINITIVELY_MISSING = [403, 404]

export const OUTPUT_REFUSED = 'OUTPUT_REFUSED'

const outputStateRead = (declaration, output) => {
    const {status, dependencyValidity, readiness} = output
    // A description over dependencies still being completed is the output's own to wait for (retrieveOutput.js).
    if (status === OUTPUT_READY && (!dependencyValidity || dependencyValidity.status === VALID)
        && (!readiness || readiness.status === OUTPUT_READY)) {
        return null
    }
    const acquisition = outputStateAcquisition(output)
    const refusedBy = acquisition === CHECKED ? upstreamRefuser(findingsOf(output)) : null
    return {
        declaration,
        outputState: true,
        selected: null,
        selects: false,
        acquisition,
        providerChain: CHECKED,
        verdict: acquisition === CHECKED ? unsupported({code: OUTPUT_REFUSED}) : NEEDS,
        ...(refusedBy && {refusedBy})
    }
}

// Found keeping it from running outranks what is still read; otherwise a description being read, or unreadable, is that.
// A described output over dependencies known unsound is refused; one whose readiness waits, or could not be had, is that.
const outputStateAcquisition = ({status, dependencyValidity, readiness}) => {
    if (readiness?.status === NOT_READY) {
        return CHECKED
    }
    if (status === OUTPUT_PENDING) {
        return CHECKING
    }
    if (status === OUTPUT_UNAVAILABLE) {
        return UNAVAILABLE
    }
    if (status === OUTPUT_INVALID || (dependencyValidity && dependencyValidity.status !== VALID)) {
        return CHECKED
    }
    return readiness?.status === OUTPUT_PENDING ? CHECKING
        : readiness?.status === OUTPUT_UNAVAILABLE ? UNAVAILABLE
            : CHECKED
}

// What an output read refuses, described or not: its description's diagnoses and what keeps it from running, each once.
const findingsOf = output => {
    const findings = output?.readiness?.findings
    return findings?.length
        ? _.uniqWith([...(output.diagnostics || []), ...findings], _.isEqual)
        : output?.diagnostics || NO_DIAGNOSTICS
}

// The recipe further up the closure whose own refusal refuses this one, if one does: where its repair lies.
const upstreamRefuser = (diagnostics = []) =>
    diagnostics
        .filter(({recipePath = []}) => recipePath.length > 1)
        .map(originOf)
        .find(Boolean) || null

// Names by recipe id from the listing, once per listing and shared by everything naming recipes from it: read, never
// changed.
export const recipeNamesOf = state => {
    const listing = state.process?.recipes || NO_LISTING
    if (!RECIPE_NAMES.has(listing)) {
        RECIPE_NAMES.set(listing, Object.fromEntries(listing.map(({id, name}) => [id, name])))
    }
    return RECIPE_NAMES.get(listing)
}

const RECIPE_NAMES = new WeakMap()

const NO_LISTING = Object.freeze([])

const keyOf = (declarationId, itemId) => `${declarationId}|${itemId ?? ''}`

// Local reads are read once for each recipe the session holds, each edit of it being another, and again as dependency
// evidence published on it expires.
const LOCAL_READS = new WeakMap()

const readLocal = (recipe, declaration, dependencyEvidence) => {
    const facts = declaration.localFacts(recipe, dependencyEvidence)
    const parameters = declaration.parameters?.(recipe) || {}
    const items = declaration.items
        ? declaration.items(facts)
        : [{facts, prerequisites: declaration.prerequisites?.(facts)}]
    return items.map(({id, path, label, facts, prerequisites = []}) => {
        const acquisition = declaration.acquisition?.(facts) || CHECKED
        return {
            declaration,
            local: true,
            item: declaration.items ? {id, path, label} : null,
            acquisition,
            providerChain: CHECKED,
            ownVerdict: acquisition === CHECKED ? declaration.requirement.evaluate(facts, parameters) : NEEDS,
            prerequisites
        }
    })
}

// Each read's effective verdict, from its own and those of its prerequisites, each resolved once. A prerequisite that was
// not read, or that depends on the read itself, is not met.
const withPrerequisites = reads => {
    const byKey = new Map(reads.map(read => [readKey(read), read]))
    const resolved = new Map()
    const resolving = new Set()
    const resolve = read => {
        const key = readKey(read)
        if (!resolved.has(key)) {
            resolving.add(key)
            const unmetPrerequisites = read.prerequisites
                .map(prerequisite => unmetPrerequisite(prerequisite, byKey, resolving, resolve))
                .filter(Boolean)
            resolving.delete(key)
            const {prerequisites: _prerequisites, ...rest} = read
            resolved.set(key, {
                ...rest,
                unmetPrerequisites,
                verdict: read.ownVerdict.status === SUPPORTED && unmetPrerequisites.length
                    ? unsupported({code: PREREQUISITE_UNMET, prerequisites: unmetPrerequisites})
                    : read.ownVerdict
            })
        }
        return resolved.get(key)
    }
    return reads.map(resolve)
}

const unmetPrerequisite = ({declaration, item}, byKey, resolving, resolve) => {
    const key = keyOf(declaration, item)
    const read = byKey.get(key)
    if (!read || resolving.has(key)) {
        return {declaration, item, label: read?.item?.label || null, section: read?.declaration.section.id || null, read: Boolean(read)}
    }
    const prerequisite = resolve(read)
    return prerequisite.verdict.status === SUPPORTED
        ? null
        : {declaration, item, label: prerequisite.item?.label || null, section: read.declaration.section.id, read: true}
}
