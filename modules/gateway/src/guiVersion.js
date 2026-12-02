import {Subject} from 'rxjs'

import {getLogger} from '#sepal/log'

const log = getLogger('guiVersion')

// The version of the gui deployed, read from the gui when it announces it started and once at gateway startup.
export class GuiVersion {
    #readVersion
    #version
    #change$ = new Subject()

    constructor(readVersion) {
        this.#readVersion = readVersion
    }

    get version() {
        return this.#version
    }

    get change$() {
        return this.#change$.asObservable()
    }

    async refresh(options = {}) {
        try {
            const version = await this.#readVersion(options)
            if (version !== this.#version) {
                log.info(version ? `gui version ${version}` : 'gui has no version')
                this.#version = version
                this.#change$.next(version)
            }
        } catch (error) {
            log.warn('Cannot read the gui version, keeping the one known:', error.message)
        }
    }
}
