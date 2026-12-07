import {catchError, map, of} from 'rxjs'

import {get$} from '~/http-client'

const JENKINS_URL = 'http://ops.sepal.io:8443'

// The deployed release. Each deploy writes it into a folder the gui container mounts rather than into the gui
// image, so a gui whose image is unchanged keeps running across deploys. Development servers have none.
export const release$ = () =>
    get$('/release.json').pipe(
        map(toRelease),
        catchError(() => of({}))
    )

// A build number names its Jenkins job by its suffix: 1234 is a build of Sepal, 1234-test one of Sepal-test
export const jenkinsBuildUrl = buildNumber => {
    const [, number, suffix] = buildNumber.match(BUILD_NUMBER)
    return `${JENKINS_URL}/job/Sepal${suffix || ''}/${number}/`
}

const BUILD_NUMBER = /^(\d+)(-[a-z]+)?$/
const GIT_COMMIT = /^[0-9a-f]{7,40}$/

const toRelease = response => ({
    buildNumber: matching(response?.buildNumber, BUILD_NUMBER),
    gitCommit: matching(response?.gitCommit, GIT_COMMIT)
})

const matching = (value, pattern) =>
    typeof value === 'string' && pattern.test(value) ? value : undefined
