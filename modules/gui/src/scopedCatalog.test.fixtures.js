import {flatten} from 'flat'
import _ from 'lodash'
import {createIntl, createIntlCache} from 'react-intl'
import {afterAll, vi} from 'vitest'

import en from '~/locale/en/translations.json'
import * as translation from '~/translate'

// The real English catalogue, formatted by an Intl instance of its own: nothing is installed in translate.jsx and the
// Moment locale is untouched, so it leaves nothing behind in a shared worker.
export const englishCatalog = () => {
    const intl = createIntl({locale: 'en', messages: flatten(en)}, createIntlCache())
    const keyOf = id => String([id].flat(Infinity).join('.'))
    const stringValues = values => _.transform(values, (result, value, key) =>
        result[key] = _.isString(value) ? value : JSON.stringify(value)
    )
    return {
        msg: (id, values = {}) => intl.formatMessage({id: keyOf(id), defaultMessage: keyOf(id)}, stringValues(values)),
        richMsg: (id, values = {}) => intl.formatMessage({id: keyOf(id), defaultMessage: keyOf(id)}, values)
    }
}

// The English catalogue for the wording a test reads, restored at file teardown.
export const useEnglishCatalog = () => {
    const english = englishCatalog()
    const spies = [
        vi.spyOn(translation, 'msg').mockImplementation(english.msg),
        vi.spyOn(translation, 'richMsg').mockImplementation(english.richMsg)
    ]
    afterAll(() => spies.forEach(spy => spy.mockRestore()))
}
