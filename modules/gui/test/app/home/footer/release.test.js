import {firstValueFrom, of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {jenkinsBuildUrl, release$} from '~/app/home/footer/release'
import * as httpClient from '~/http-client'

describe('release$', () => {
    let get

    beforeEach(() => {
        get = vi.spyOn(httpClient, 'get$')
    })

    afterEach(() => {
        get.mockRestore()
    })

    it('reads the deployed build number and commit the gui serves', async () => {
        get.mockReturnValue(of({buildNumber: '1234-test', gitCommit: '8a162d5f9c'}))

        const release = await firstValueFrom(release$())

        expect(release).toEqual({buildNumber: '1234-test', gitCommit: '8a162d5f9c'})
        expect(get.mock.calls).toEqual([['/release.json']])
    })

    it('has no release when the gui serves none', async () => {
        get.mockReturnValue(throwError(() => ({status: 404})))

        expect(await firstValueFrom(release$())).toEqual({})
    })

    it.each([[null], ['<html></html>'], [{buildNumber: 1234, gitCommit: 'not a commit'}]])(
        'leaves out what a response of %j does not hold as a release', async response => {
            get.mockReturnValue(of(response))

            expect(await firstValueFrom(release$())).toEqual({buildNumber: undefined, gitCommit: undefined})
        })
})

describe('jenkinsBuildUrl', () => {
    it.each([
        ['1234', 'http://ops.sepal.io:8443/job/Sepal/1234/'],
        ['1234-test', 'http://ops.sepal.io:8443/job/Sepal-test/1234/'],
        ['1234-hotfix', 'http://ops.sepal.io:8443/job/Sepal-hotfix/1234/']
    ])('links build %s to the build of its job', (buildNumber, url) => {
        expect(jenkinsBuildUrl(buildNumber)).toBe(url)
    })
})
