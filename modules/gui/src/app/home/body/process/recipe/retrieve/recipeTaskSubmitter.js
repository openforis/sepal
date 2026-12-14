import _ from 'lodash'

import {isCanonicalDescription} from '#sepal/recipe/output/product'
import {RECIPE_REF} from '#sepal/recipe/source/reference'
import api from '~/apiRegistry'
import {recipeVisualizations} from '~/app/home/body/process/recipe/outputs/visualizations'
import {getTaskInfo} from '~/app/home/body/process/recipe/retrieve/recipeOutputPath'
import {getRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {publishEvent} from '~/eventPublisher'
import {getLogger} from '~/log'
import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

import {assessRetrieveSelection, physicalRequest, RETRIEVABLE} from './retrieveOutput'

const log = getLogger('retrieveOutput')

export const REFUSED = 'REFUSED'
export const DISPATCH_STARTED = 'DISPATCH_STARTED'

// The form has saved its options. Authorize those options from the session as it stands now.
export const submitRetrieve = ({
    read, retrieveOptions, requestOf = physicalRequest, task = {}, formatTitle, submitTask,
    submitExport = submitExportTask, now = Date.now
}) => {
    let recipe, destination
    try {
        const current = read(now())
        if (!current) {
            return {status: REFUSED}
        }
        recipe = current.recipe
        const output = !submitTask && current.output.description
            ? {...current.output, bands: current.output.description.output.bands}
            : current.output
        const {names, unrecognized, retrieveOptions: options} = requestOf({recipe, output, retrieveOptions})
        destination = options.destination
        const {decision, requirements} = assessRetrieveSelection({
            output, pending: current.pending, names, unrecognized, destination, task
        }, !submitTask)
        if (decision.status !== RETRIEVABLE) {
            log.warn(`Retrieve refused for recipe ${recipe.id}:`, decision)
            return {status: REFUSED, decision}
        }
        if (submitTask) {
            submitTask({recipe, retrieveOptions: options})
            return {status: DISPATCH_STARTED}
        }

        validateDescription(recipe, output.description)
        const {selectedBandNames, pyramidingPolicy} = requirements
        const title = formatTitle({destination, name: recipe.title || recipe.placeholder})
        submitExport(buildImageExportTask(recipe, {
            retrieveOptions: {...options, bands: selectedBandNames},
            pyramidingPolicy,
            title,
            includeTimeRange: task.includeTimeRange,
            visualizationBands: Object.fromEntries(output.bands
                .filter(({name}) => selectedBandNames.includes(name))
                .map(({name, dataType}) => [name, {dataType}]))
        }))
    } catch (error) {
        log.error(`Retrieve blocked for recipe ${recipe?.id}:`, error)
        return {status: REFUSED, error}
    }

    try {
        publishEvent('submit_task', {
            recipe_type: recipe.type,
            destination,
            ...(task.dataSetType && {data_set_type: task.dataSetType})
        })
    } catch (error) {
        log.warn(`Could not publish Retrieve analytics for recipe ${recipe.id}:`, error)
    }
    return {status: DISPATCH_STARTED}
}

// Decorators may describe another recipe's bands, but the execution reference must name this recipe's image.
const validateDescription = (recipe, description) => {
    if (!description) {
        throw new Error(`Recipe ${recipe.id} has no image output description to decide its export requirements`)
    }
    const {executionReference, output} = description
    if (executionReference?.type !== RECIPE_REF || executionReference.id !== recipe.id) {
        throw new Error(`Resolved image output describes execution ${JSON.stringify(executionReference)}, not the submitted recipe ${recipe.id}`)
    }
    if (!isCanonicalDescription(description)) {
        throw new Error(`Resolved image output describes the map product ${output.product.name} of recipe ${recipe.id}, not its image output`)
    }
}

// Authorized options carry the exact band names selected from the output and the applicable policies.
const buildImageExportTask = (recipe, {retrieveOptions: options, pyramidingPolicy, title, includeTimeRange = true, visualizationBands}) => {
    const name = recipe.title || recipe.placeholder
    // Drive names the files after the recipe where no prefix is given: the task names the prefix they are written with.
    const retrieveOptions = options.destination === 'DRIVE'
        ? {...options, filenamePrefix: options.filenamePrefix?.trim() || name}
        : options
    const {destination, bands} = retrieveOptions

    const visualizations = recipeVisualizations(recipe, visualizationBands)
    
    // Build recipe properties
    const recipeProperties = {
        recipe_id: recipe.id,
        recipe_projectId: recipe.folderId,
        recipe_type: recipe.type,
        recipe_title: recipe.title || recipe.placeholder,
        ..._(recipe.model)
            .mapValues(value => JSON.stringify(value))
            .mapKeys((_value, key) => `recipe_${key}`)
            .value()
    }
    
    // Add time range if needed
    if (includeTimeRange) {
        const recipeType = getRecipeType(recipe.type)
        // Date range is optional metadata. Keep the type lookup strict when time metadata is requested;
        // decorator inheritance belongs to output resolution.
        const [timeStart, timeEnd] = (recipeType.getDateRange?.(recipe) || [])
            .map(date => date.valueOf())
        if (timeStart !== undefined && timeEnd !== undefined) {
            recipeProperties['system:time_start'] = timeStart
            recipeProperties['system:time_end'] = timeEnd
        }
    }
    
    const taskInfo = getTaskInfo({
        recipe,
        destination,
        retrieveOptions
    })
    
    // Build base image object
    let image = {
        ..._.omit(retrieveOptions, ['pyramidingPolicy']),
        recipe: _.omit(recipe, ['ui']),
        bands: {selection: bands},
        visualizations,
        properties: recipeProperties
    }
    
    // Only physical facts decide a policy. Without them none is sent, and Earth Engine's own default applies.
    if (pyramidingPolicy) {
        image.pyramidingPolicy = pyramidingPolicy
    }
    
    if (destination === 'DRIVE') {
        image = {...image, driveFolder: taskInfo.outputPath}
    }
    
    return {
        operation: `image.${destination}`,
        params: {title, description: name, image, taskInfo}
    }
}

// The Retrieve panel has closed by the time the task service answers, so a rejection is reported here or not at all.
export const submitExportTask = task =>
    api.tasks.submit$(task).subscribe({
        error: error => Notifications.error({
            message: msg('process.retrieve.error.submit'),
            error: error.response?.message
        })
    })
