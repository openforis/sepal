import {msg} from '~/translate'

import {at, locationPath, ROOT} from './recipeTree'

// The root has no name of its own, so a message calls it by the breadcrumb's name.
export const folderLabel = (folders, folderId) =>
    at(folderId) === ROOT ? msg('process.recipeList.root') : locationPath(folders, folderId)
