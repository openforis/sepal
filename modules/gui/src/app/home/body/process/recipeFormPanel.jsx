import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'

import {actionBuilder} from '~/action-builder'
import {initValues} from '~/app/home/body/process/recipe'
import {initialSectionModel} from '~/app/home/body/process/recipe/collections/initialSources'
import {CalculatedResult} from '~/app/home/body/process/recipe/editing/calculatedResult'
import {commitRecipe, DerivedResult} from '~/app/home/body/process/recipe/editing/derivedResult'
import {LocalCandidate} from '~/app/home/body/process/recipe/editing/localCandidate'
import {OutputCandidate} from '~/app/home/body/process/recipe/editing/outputCandidate'
import {SourceCandidate} from '~/app/home/body/process/recipe/editing/sourceCandidate'
import {feedbackContent, joinFeedbackContent} from '~/app/home/body/process/recipe/requirements/feedbackMessageContent'
import {sourceInputFeedback} from '~/app/home/body/process/recipe/requirements/sourceInputFeedback'
import {configurationGate} from '~/app/home/body/process/recipe/requirements/sourceRequirements'
import {withRecipe} from '~/app/home/body/process/recipeContext'
import {getRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {withSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import {select, subscribe} from '~/store'
import {withActivatable} from '~/widget/activation/activatable'
import {Form} from '~/widget/form'
import {FormContext} from '~/widget/form/context'
import {withForm} from '~/widget/form/form'
import {withInputFeedback} from '~/widget/form/inputFeedback'
import {withPanelWizard} from '~/widget/panelWizard'

const Context = React.createContext()

const defaultPolicy = ({values, panelWizard: {wizard}}) =>
    wizard || selectFrom(values, 'dirty')
        ? {_: 'disallow'}
        : {_: 'allow-then-deactivate'}

// What may open beside a form panel (widget/activation/activationPolicy.js): its policy - by default nothing over a set-up
// wizard or unapplied edits, and otherwise anything, which closes it - with what the panel adds by id.
export const recipeFormPanelPolicy = ({policy = defaultPolicy, additionalPolicy = () => ({})} = {}) =>
    props => ({...policy(props), ...additionalPolicy(props)})

export const recipeFormPanel = (
    {
        id,
        fields,
        constraints,
        path,
        mapRecipeToProps = () => ({}),
        modelToValues = model => ({...model}),
        valuesToModel = values => ({...values}),
        policy = defaultPolicy,
        additionalPolicy = () => ({})
    }) => {
    path = path || (() => id)
    const createMapRecipeToProps = mapRecipeToProps => {
        return (recipe, props) => {
            const evaluatedPath = path(props)
            if (!evaluatedPath) {
                return null
            }
            const additionalProps = mapRecipeToProps(recipe)
            const model = selectFrom(recipe, ['model', evaluatedPath])
            const values = selectFrom(recipe, ['ui', evaluatedPath])
            return {recipeId: recipe.id, model, values, ...additionalProps}
        }
    }

    const valuesSpec = {
        getModel: props => props.model,
        getValues: props => props.values,
        modelToValues: (model, props) => {
            const recipe = select(['process.loadedRecipes', props.recipeId])
            const {initialSources} = getRecipeType(recipe?.type) || {}
            return modelToValues(initialSectionModel(recipe, path(props), model, initialSources), props)
        },
        onInitialized: ({values, props}) => {
            const {recipeStatePath: statePath} = props
            const evaluatedPath = path(props)
            setValues({evaluatedPath, statePath, values})
        }
    }

    // A panel whose id names a section the recipe's type declares source requirements for judges its values by them
    // before they are applied (sourceCandidate.js). What it finds holds Apply back as an invalid field does, and is told
    // to the form input the section declares (`section.input`, sourceRequirements.js) as that input's feedback
    // (inputFeedback.js) - for a section configuring something depending on the source, the input of the setting its
    // refusal asks to change. A section declaring none says what is wrong with its settings on its toolbar button alone.
    const sourceSectionOf = props => {
        const declarations = getRecipeType(select(['process.loadedRecipes', props.recipeId, 'type']))?.sourceRequirements || []
        return declarations.find(({role, section}) => role && section.id === id)?.section || null
    }

    // A panel a requirement its recipe's output read judges names as the editor of one item (`editor.panel`) judges its
    // values by that requirement, over the recipe built from that item alone (outputCandidate.js): what it finds is told
    // to `editor.input` and holds Apply back - or, where `editor.input` is a function of a finding and the values, to the
    // input it names for each, as `editor.describe(findings, values)` says them. Pending or failed, it holds nothing
    // back. Multiple declarations may explain different fields; presentation-only declarations opt out of holding Apply.
    const outputEditorsOf = props => {
        const declarations = getRecipeType(select(['process.loadedRecipes', props.recipeId, 'type']))?.sourceRequirements || []
        return declarations.filter(({outputDiagnostics, editor}) => outputDiagnostics && editor?.panel === id)
    }

    // A panel a result its recipe's type declares calculated names (`calculatedResults`, calculatedResult.js) is given
    // one binding for each, by its id (`calculatedResults`): while the panel is open it calculates what the edit requires
    // through the source runtime, keeps the evidence of what the edit asks current, and holds Apply back while the edited
    // result is not applicable.
    const calculatedResultsOf = (props, onChange) => {
        const {recipeId, sourceRuntime} = props
        const recipePath = ['process.loadedRecipes', recipeId]
        const read = () => select(recipePath)
        const recipe = {
            read,
            gate: operation => configurationGate({recipe: read(), operation}),
            watchEvidence: listener => subscribe([...recipePath, 'ui', 'dependencyEvidence'], listener)
        }
        const declarations = getRecipeType(read()?.type)?.calculatedResults || []
        return Object.fromEntries(declarations
            .filter(({panel}) => panel === id)
            .map(declaration => [declaration.id, new CalculatedResult({sourceRuntime, recipe, declaration, valuesToModel, onChange})]))
    }

    // A panel requirements over the recipe's own configuration (`localFacts`) name as their editor (`editor.panel`) judges
    // its values by them, over the recipe as they would leave it (localCandidate.js): what they find is told to
    // `editor.input`, and holds Apply back as the editor says. Requirements naming no editor judge what was applied alone.
    const localCandidateOf = (props, submission) => {
        const declarations = (getRecipeType(select(['process.loadedRecipes', props.recipeId, 'type']))?.sourceRequirements || [])
            .filter(({localFacts, editor}) => localFacts && editor?.panel === id)
        return declarations.length
            ? new LocalCandidate({recipeId: props.recipeId, declarations, submission})
            : null
    }

    // A panel a result its recipe's type declares derived names (`derivedResults`, derivedResult.js) keeps it derived in
    // its draft from the recipe as the values would leave it, and refuses a submission it is not derived for.
    const derivedResultsOf = (props, setValues) => {
        const declarations = getRecipeType(select(['process.loadedRecipes', props.recipeId, 'type']))?.derivedResults || []
        return declarations
            .filter(({panel}) => panel === id)
            .map(declaration => new DerivedResult({recipeId: props.recipeId, declaration, valuesToModel, setValues}))
    }

    const outputCandidateOf = (declaration, props, submission, onChange) => {
        const {recipeId, sourceRuntime} = props
        return declaration && sourceRuntime
            ? new OutputCandidate({sourceRuntime, recipeId, declaration, submission, onChange})
            : null
    }

    const sourceCandidateOf = (section, props, onChange) => {
        const {recipeId, sourceRuntime} = props
        return section
            ? new SourceCandidate({sourceRuntime, recipeId, section: id, path: path(props), valuesToModel, onChange})
            : null
    }

    return WrappedComponent => {
        const policyToApply = recipeFormPanelPolicy({policy, additionalPolicy})
        // [HACK] Using withRecipe() twice.
        // withActivatable() is dependent on recipe for its policy -> withRecipe() before withActivatable()
        // withRecipe() is dependent on activatable props -> withActivatable() before withRecipe()
        return compose(
            class RecipeFormPanelHOC extends React.Component {
                state = {}

                constructor(props) {
                    super(props)
                    const {values, recipeStatePath: statePath, form} = props
                    this.prevValues = values
                    this.additionalUpdates = NO_UPDATES
                    const submission = values => this.submission(values)
                    this.sourceSection = sourceSectionOf(props)
                    this.sourceCandidate = sourceCandidateOf(this.sourceSection, props, () => this.mounted && this.setState(
                        ({sourceCandidateChanges = 0}) => ({sourceCandidateChanges: sourceCandidateChanges + 1})
                    ))
                    this.outputEditors = outputEditorsOf(props).map(declaration => ({
                        declaration,
                        candidate: outputCandidateOf(declaration, props, submission, () => this.mounted && this.setState(
                            ({outputCandidateChanges = 0}) => ({outputCandidateChanges: outputCandidateChanges + 1})
                        ))
                    }))
    
                    this.calculatedResults = calculatedResultsOf(props, () => this.mounted && this.setState(
                        ({calculationChanges = 0}) => ({calculationChanges: calculationChanges + 1})
                    ))
                    this.localCandidate = localCandidateOf(props, submission)
                    this.derivedResults = derivedResultsOf(props, values =>
                        Object.entries(values).forEach(([name, value]) => this.props.inputs[name]?.set(value)))

                    form.onDirtyChanged(dirty => setDirty({evaluatedPath: path(props), statePath, dirty}))
                }
    
                render() {
                    const {recipeStatePath: statePath, activatable: {deactivate}} = this.props
                    const form = this.form()
                    return (
                        <Context.Provider value={{
                            id,
                            evaluatedPath: path(this.props),
                            form,
                            sourceCandidate: this.sourceCandidate,
                            outputEditors: this.outputEditors,
                            calculatedResults: Object.values(this.calculatedResults),
                            localCandidate: this.localCandidate,
                            derivedResults: this.derivedResults,
                            statePath,
                            // List panels deliberately have no serializer: their entries are already applied.
                            submission: valuesToModel ? values => this.submission(values) : null,
                            adoptAdditionalUpdates: additionalUpdates => {
                                this.additionalUpdates = additionalUpdates || NO_UPDATES
                            },
                            deactivate,
                            prevValues: this.prevValues
                        }}>
                            <FormContext form={form}>
                                {React.createElement(WrappedComponent, {...this.props, form, sourceCandidate: this.sourceCandidate,
                                    calculatedResults: this.calculatedResults,
                                    inputs: this.props.presentInputs ? this.props.presentInputs(this.props.inputs, modelToValues) : this.props.inputs})}
                            </FormContext>
                        </Context.Provider>
                    )
                }

                // A declaration waiting while a set-up wizard has its section open as its step (`wizardStepMark: false`,
                // sourceRequirements.js) says what it finds there only beside an input already saying its own error: as
                // the input's own validation does, once it has been interacted with. So does one restating an input's own
                // required rule (`editor.quietWhileEdited`) for an input the draft has changed: what the draft left
                // incomplete is work not yet done, while what was saved incomplete is said at once.
                presented(declaration, feedback) {
                    const {form, inputs, panelWizard} = this.props
                    const atStep = declaration.wizardStepMark === false && panelWizard?.wizard && panelWizard.step === declaration.section.id
                    if (!atStep && !declaration.editor.quietWhileEdited) {
                        return feedback
                    }
                    const waits = name => atStep || inputs?.[name]?.isDirty()
                    return _.pickBy(feedback, (_feedback, name) => !waits(name) || form.getErrorMessage(name))
                }

                componentDidMount() {
                    this.mounted = true
                    this.updateCandidates()
                }

                // What submitting the values commits (setModelAndValues): the panel's model at its path - as the panel
                // applies it over what the recipe holds there (`modelToApply`) - and the rest of the recipe they imply
                // (RecipeFormPanel's additionalUpdates). Its candidates judge the recipe as this leaves it. A draft giving
                // no model yet implies nothing else.
                submission(values) {
                    const {model, modelToApply} = this.props
                    const panelModel = valuesToModel(values, this.props)
                    return {
                        path: path(this.props),
                        model: modelToApply ? modelToApply(panelModel, model) : panelModel,
                        updates: panelModel ? this.additionalUpdates(values) : []
                    }
                }

                componentDidUpdate() {
                    this.updateCandidates()
                }

                componentWillUnmount() {
                    this.mounted = false
                    this.sourceCandidate?.stop()
                    this.outputEditors.forEach(({candidate}) => candidate?.stop())
                    Object.values(this.calculatedResults).forEach(result => result.stop())
                }

                updateCandidates() {
                    const values = this.props.form.values()
                    this.sourceCandidate?.update(values)
                    this.outputEditors.forEach(({candidate}) => candidate?.update(values))
                    Object.values(this.calculatedResults).forEach(result => result.update(values))
                    this.localCandidate?.update(values)
                    this.derivedResults.forEach(result => result.update(values))
                }

                form() {
                    const {form} = this.props
                    const sourceCandidate = this.sourceCandidate
                    const outputEditors = this.outputEditors
                    const calculatedResults = Object.values(this.calculatedResults)
                    const localCandidate = this.localCandidate
                    if (!sourceCandidate && !outputEditors.length && !calculatedResults.length && !localCandidate) {
                        return form
                    }
                    const sourceInput = sourceCandidate && this.sourceSection.input?.(form.values(), sourceCandidate.refusal())
                    const sourceFeedback = sourceCandidate && sourceInputFeedback(sourceCandidate.status(), () => sourceCandidate.refresh())
                    const outputFeedback = outputEditors.reduce((feedback, {declaration, candidate}) => {
                        const findings = candidate?.findings()
                        return findings
                            ? _.mergeWith(feedback, this.presented(declaration, outputFeedbackOf(declaration.editor, findings, form.values())), combineFeedback)
                            : feedback
                    }, {})
                    const localFeedback = localCandidate?.feedback() || {}
                    return withInputFeedback(form, {
                        feedbackOf: name => _.mergeWith({}, name === sourceInput ? sourceFeedback : null, outputFeedback[name], localFeedback[name], combineFeedback),
                        blocked: () => Boolean(sourceCandidate?.refused() || outputEditors.some(({declaration, candidate}) =>
                            declaration.editor.blocksApply !== false && candidate?.refused()
                        ) || calculatedResults.some(result => result.refused()) || localCandidate?.refused())
                    })
                }
            },
            withForm({fields, constraints}),
            initValues(valuesSpec),
            withRecipe(createMapRecipeToProps(mapRecipeToProps)),
            withActivatable({id, policy: policyToApply}),
            withRecipe(createMapRecipeToProps(mapRecipeToProps)),
            withPanelWizard(),
            withSourceRuntime()
        )
    }
}

export const RecipeFormPanel = ({className, placement, isActionForm, additionalUpdates, accepts, onApply, onCancel, onClose, children}) =>
    <Context.Consumer>
        {({id, evaluatedPath, form, sourceCandidate, outputEditors, calculatedResults, localCandidate, derivedResults, statePath, submission, adoptAdditionalUpdates, deactivate, prevValues}) => {
            adoptAdditionalUpdates(additionalUpdates)
            const wrappedOnApply = values => {
                if (isActionForm) {
                    setValues({evaluatedPath, statePath, values})
                    onApply && onApply(values)
                } else if (submission) {
                    const {model, updates} = submission(values)
                    setModelAndValues({evaluatedPath, statePath, model, values, updates})
                    onApply && onApply(values, model, prevValues)
                }
            }
            return (
                <Form.Panel
                    id={id}
                    className={className}
                    placement={placement}
                    form={form}
                    accepts={values => {
                        // Recheck the submitted draft, including Enter/Next and changes since the last render. Every derived
                        // result is asked, so each one not derived for the draft is derived again.
                        sourceCandidate?.update(values)
                        outputEditors.forEach(({candidate}) => candidate?.update(values))
                        calculatedResults.forEach(result => result.update(values))
                        localCandidate?.update(values)
                        const derived = derivedResults.map(result => result.accepts(values)).every(Boolean)
                        return derived
                            && !sourceCandidate?.refused()
                            && !outputEditors.some(({declaration, candidate}) => declaration.editor.blocksApply !== false && candidate?.refused())
                            && !calculatedResults.some(result => result.refused())
                            && !localCandidate?.refused()
                            && (!accepts || accepts(values))
                    }}
                    isActionForm={isActionForm}
                    onApply={values => {
                        wrappedOnApply(values)
                    }}
                    onCancel={() => {
                        onCancel && onCancel()
                    }}
                    onClose={() => {
                        deactivate()
                        onClose && onClose()
                    }}
                >
                    {children}
                </Form.Panel>
            )
        }}
    </Context.Consumer>

RecipeFormPanel.propTypes = {
    children: PropTypes.any.isRequired,
    // Whether the values may be applied as the session now stands: refused, nothing is committed and the panel stays
    // open (widget/form/panel.jsx).
    accepts: PropTypes.func,
    // The rest of the recipe this panel's values imply, as [{path, value, merge}] over recipe-relative
    // paths, published in the same action as the panel's own model, and judged with it before Apply (formSubmission.js).
    additionalUpdates: PropTypes.func,
    className: PropTypes.string,
    isActionForm: PropTypes.any,
    placement: PropTypes.any,
    onApply: PropTypes.func,
    onCancel: PropTypes.func,
    onClose: PropTypes.func
}

const NO_UPDATES = () => []

// One action, so no subscriber observes this panel's new model beside settings it was applied to replace, or before what
// the recipe's type derives from it (commitRecipe).
const setModelAndValues = ({evaluatedPath, statePath, model, values, updates = []}) => {
    if (!evaluatedPath)
        return
    return commitRecipe(statePath, updates
        .reduce(
            (builder, {path, value, merge}) => merge
                ? builder.assign([statePath, path], value)
                : builder.set([statePath, path], value),
            actionBuilder('SET_MODEL_AND_VALUES', {evaluatedPath, model, values})
                .setIfChanged([statePath, 'ui', evaluatedPath], values)
                .setIfChanged([statePath, 'model', evaluatedPath], model)
        ))
}

const setValues = ({evaluatedPath, statePath, values}) => {
    if (!evaluatedPath)
        return
    actionBuilder('SET_VALUES', {evaluatedPath, values})
        .setIfChanged([statePath, 'ui', evaluatedPath], values)
        .dispatch()
}

const setDirty = ({evaluatedPath, statePath, dirty}) => {
    if (!evaluatedPath)
        return
    actionBuilder('SET_DIRTY', {evaluatedPath, dirty})
        .setIfChanged([statePath, 'ui', evaluatedPath, 'dirty'], dirty)
        .dispatch()
}

// What a candidate's findings tell each input of the panel: all of them to the editor's one input - as the editor says
// them there (`editor.message(findings)`) or as the requirement does - or each to the input the editor names for it, as
// the editor says them given the candidate's item (`editor.describe(diagnostics, values, item)`).
const outputFeedbackOf = (editor, findings, values) => {
    if (typeof editor.input !== 'function') {
        return {[editor.input]: {
            error: feedbackContent({
                message: editor.message ? editor.message(findings) : findings.message,
                messageContent: editor.messageContent ? editor.messageContent(findings) : findings.messageContent
            }),
            diagnostics: findings.diagnostics,
            ...(findings.referenceFeedback && {referenceFeedback: findings.referenceFeedback})
        }}
    }
    const byInput = _.groupBy(findings.diagnostics, diagnostic => editor.input(diagnostic, values))
    return _.mapValues(byInput, diagnostics => ({error: editor.describe(diagnostics, values, findings.item), diagnostics}))
}

// Preserve all explanations when declarations address the same field.
const combineFeedback = (previous, next, key) => {
    if (key === 'error' && previous && next) {
        return joinFeedbackContent([previous, next])
    }
    if (Array.isArray(previous) && Array.isArray(next)) {
        return [...previous, ...next]
    }
}
