import moment from 'moment'
import {forkJoin, of, switchMap} from 'rxjs'

import ImageFactory from '#sepal/ee/imageFactory'
import {withOutputBands} from '#sepal/ee/outputBands'

import {resolveRequestedImageOutput$} from './imageOutput.js'
import {startImageToWorkspaceExport$} from './toWorkspace.js'

// The image is built only for a recipe that can run as it is asked to (resolveRequestedImageOutput$, imageOutput.js).
// Establishing that may itself read Earth Engine. Whether a file can hold the bands - a CCDC's are arrays - is not
// judged there.
export const startImageWorkspaceExport$ = ({image: {recipe, workspacePath: _workspacePath, bands, filenamePrefix, scale, ...retrieveOptions}}, {sepalUser}) => {
    const description = recipe.title || recipe.placeholder
    const request = withOutputBands(bands)
    return resolveRequestedImageOutput$(recipe, request).pipe(
        switchMap(() => {
            const factory = ImageFactory(recipe, request)
            return forkJoin({image: factory.getImage$(), geometry: factory.getGeometry$(), bandTypes: of(factory.getBandTypes?.())})
        }),
        switchMap(({image, geometry, bandTypes}) => startImageToWorkspaceExport$({
            ...retrieveOptions,
            image,
            folder: `${description}_${moment().format('YYYY-MM-DD_HH:mm:ss.SSS')}`,
            description: filenamePrefix || description,
            region: geometry.bounds(scale),
            scale,
            bandTypes
        }, {sepalUser}))
    )
}
