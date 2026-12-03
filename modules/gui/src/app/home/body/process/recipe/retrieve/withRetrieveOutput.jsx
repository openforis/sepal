import React from 'react'
import {ReactReduxContext} from 'react-redux'

import {compose} from '~/compose'
import {connect} from '~/connect'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

import {assetEvidenceOfState} from '../../sourceRuntime/assetEvidence'
import {recordStalenessOfState} from '../../sourceRuntime/recordCurrency'
import {withRecipeReads} from '../../sourceRuntime/sourceRuntimeContext'
import {buildMapDependencyGraph} from '../outputs/mapDependencyGraph'
import {OutputWatch} from '../outputs/outputWatch'
import {IMAGE_OUTPUT} from '../outputs/recipeOutput'
import {REFUSED, submitRetrieve} from './recipeTaskSubmitter'

// Gives a Retrieve panel the read of its recipe's image output, and watches that question for as long as the panel is
// open. The source runtime loads what the read needs, shared with a map layer asking the same question, and holds it
// for as long as either watches it; closing one never cancels what the other still needs (outputWatch.js).
//
//   retrieveOutput      the read this render was made from: {recipe, output, pending}
//   readRetrieveOutput  the read as the session stands at the moment it is called, for a submission to decide from
//   submitRetrieveOutput  submits options after the form saves them, reading the session again
//   refreshRetrieveOutput  an explicit refresh of the output and what it reads, for recovering from a failure
//
// Both read the store the panel is rendered under, rather than the props a render was given, so a submission cannot
// decide from a render that the session has since moved past. The connected graph, staleness, saves and asset evidence
// only make a change to any record it holds, to the listing, to a save or to what is known of an asset re-render the
// panel.
//
// A request about something else - Time Series' indicators - is held to the image output all the same, so every panel
// reads and watches it.

const mapStateToProps = (state, {recipeId}) => {
    const loadedRecipes = selectFrom(state, 'process.loadedRecipes')
    const recipe = loadedRecipes?.[recipeId]
    return {
        retrieveGraph: recipe ? buildMapDependencyGraph({recipe, loadedRecipes}) : null,
        retrieveStaleness: recordStalenessOfState(state),
        retrieveSaves: selectFrom(state, 'process.saveStates'),
        retrieveAssets: assetEvidenceOfState(state)
    }
}

export const withRetrieveOutput = () => WrappedComponent => {
    class RetrieveOutputOwner extends React.Component {
        static contextType = ReactReduxContext

        mounted = false
        watch = new OutputWatch({
            sourceRuntime: this.props.sourceRuntime,
            onChange: () => this.mounted && this.forceUpdate()
        })

        constructor(props) {
            super(props)
            this.read = this.read.bind(this)
            this.submit = this.submit.bind(this)
            this.refresh = this.refresh.bind(this)
        }

        render() {
            const {
                retrieveGraph: _retrieveGraph, retrieveStaleness: _retrieveStaleness, retrieveSaves: _retrieveSaves,
                retrieveAssets: _retrieveAssets, recipeOutput: _recipeOutput, recipeRetrieve: _recipeRetrieve,
                sourceRuntime: _sourceRuntime, ...props
            } = this.props
            return <WrappedComponent {...props} retrieveOutput={this.read()} readRetrieveOutput={this.read}
                submitRetrieveOutput={this.submit} refreshRetrieveOutput={this.refresh}/>
        }

        // Opening a Retrieve renews the listing it will be authorized by, if it is older than a minute, even while its
        // question is already watched.
        componentDidMount() {
            this.mounted = true
            this.props.sourceRuntime.refreshRecipeListing()
            this.update()
        }

        componentDidUpdate() {
            this.update()
        }

        componentWillUnmount() {
            this.mounted = false
            this.watch.stop()
        }

        update() {
            const {recipeId} = this.props
            this.watch.update({recipeId, product: {name: IMAGE_OUTPUT}})
        }

        refresh() {
            const {recipeId, sourceRuntime} = this.props
            return sourceRuntime.refreshOutput({recipeId, product: {name: IMAGE_OUTPUT}})
        }

        read(now) {
            const {recipeId, recipeRetrieve, sourceRuntime} = this.props
            return recipeRetrieve.read({
                state: this.context.store.getState(),
                recipeId,
                now,
                heldFor: key => sourceRuntime.heldFor(key),
                evidenceOwnerOf: id => sourceRuntime.evidenceOwnerOf(id)
            })
        }

        submit(options) {
            const outcome = submitRetrieve({
                ...options,
                read: this.read,
                formatTitle: ({destination, name}) => msg(['process.retrieve.form.task', destination], {name})
            })
            if (outcome.status === REFUSED) {
                Notifications.error({message: msg('process.retrieve.error.imageOutput')})
            }
            return outcome
        }
    }

    return compose(
        RetrieveOutputOwner,
        connect(mapStateToProps),
        withRecipeReads()
    )
}
