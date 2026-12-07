import _ from 'lodash'

import {describeFeedback, feedbackMessage, feedbackText, joinFeedback, recipeReference} from './feedbackMessage'
import {establishesOwnDefect, restrictionOf} from './referenceFindings'

// Presentation of confirmed upstream readiness findings at the selections that declare those dependencies.
// No operations: the existing output read still decides gates. A caller binding the selected reference's editor uses
// the same finding to block committing an unusable selection. A recipe not established unsound by itself (establishesOwnDefect) is not
// said to need attention: what the recipe using it cannot do with it is, as that recipe's requirement, whether it is the
// one selected or one further up.
export const referenceFeedback = ({section, roles, itemOf}) => ({
    id: `${section.id}.referencedRecipes`,
    section,
    requirement: {
        id: `${section.id}.referencedRecipes`,
        describe: ({item: {referenceFeedback}}) => ({...describeFeedback(message(referenceFeedback)), details: [], referenceFeedback})
    },
    summary: reads => feedbackText(summary(reads)),
    summaryContent: summary,
    outputDiagnostics: {
        codes: [],
        upstreamReferences: roles,
        itemOf: (diagnostic, recipe, context) => {
            const item = itemOf(diagnostic, recipe, context)
            const named = id => ({id, name: context.recipeNames[id] || id})
            const findings = diagnostic.findings || []
            const unsound = findings.filter(establishesOwnDefect).map(({recipePath}) => recipePath.at(-1))
            return item && {
                ...item,
                referenceFeedback: {
                    reference: named(diagnostic.reference.id),
                    origins: diagnostic.origins.map(named),
                    causes: diagnostic.origins.filter(id => !findings.length || unsound.includes(id)).map(named),
                    unsuitable: _.uniqBy(findings.filter(finding => !establishesOwnDefect(finding)), ({code, recipePath}) => JSON.stringify([code, recipePath]))
                        .map(finding => ({finding, consumer: named(finding.recipePath.at(-2)), recipe: named(finding.recipePath.at(-1))}))
                }
            }
        }
    },
    operations: []
})

// Each use found through a reference that cannot be made, said with its repair - selecting another recipe, for opening
// the one used shows nothing to repair: where this recipe selects it, or else naming the recipe further up that does.
// A reason it does not know it says without claiming either recipe is broken. Null where there is none.
export const unsuitabilityOf = feedback => feedbackText(unsuitabilityMessage(feedback))

export const unsuitabilityMessage = ({unsuitable = []}) => unsuitable.length
    ? joinFeedback(_.uniqBy(_.sortBy(unsuitable, ({finding}) => finding.recipePath.length)
        .map(({finding, consumer, recipe}) => {
            const key = restrictionOf(finding) || 'recipeUnusable'
            return finding.recipePath.length === 2
                ? feedbackMessage(`process.source.status.${key}`, {recipe: recipeReference(recipe.id, recipe.name), count: finding.count})
                : feedbackMessage(`process.source.status.${key}Upstream`, {consumer: recipeReference(consumer.id, consumer.name), recipe: recipeReference(recipe.id, recipe.name), count: finding.count})
        }), value => JSON.stringify(value)))
    : null

// The recipes through a reference that need attention by themselves, rather than for the use another makes of them.
export const causesOf = ({origins, causes = origins}) => causes

// Keep identity separate from prose: same-named recipes remain distinct, and future navigation needs no text parsing.
const summary = reads => joinFeedback(reads.map(({ownVerdict}) => message(ownVerdict.diagnostic.item.referenceFeedback)))

const message = referenceFeedback => {
    const unsuitability = unsuitabilityMessage(referenceFeedback)
    const causes = causesOf(referenceFeedback)
    return joinFeedback([unsuitability, (causes.length || !unsuitability) && unsoundMessage(referenceFeedback.reference, causes)])
}

const unsoundMessage = (reference, origins) => {
    // Origins are already deduplicated by ID by the bridge. Partition only the wording, keeping metadata intact.
    const upstream = origins.filter(({id}) => id !== reference.id)
    const ownProblem = origins.some(({id}) => id === reference.id)
    if (!upstream.length) {
        return feedbackMessage('process.source.status.recipeNeedsAttention', {recipe: recipeReference(reference.id, reference.name)})
    }
    const template = ownProblem
        ? upstream.length === 1 ? 'recipeAlsoDependsOn' : 'recipeAlsoDependsOnOrigins'
        : upstream.length === 1 ? 'recipeBlockedBy' : 'recipeBlockedByOrigins'
    return feedbackMessage(`process.source.status.${template}`, {
        recipe: recipeReference(reference.id, reference.name),
        origins: joinFeedback(upstream.map(({id, name}) => recipeReference(id, name)), ', ')
    })
}
