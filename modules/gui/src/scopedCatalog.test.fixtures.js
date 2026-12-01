import {flatten} from 'flat'
import _ from 'lodash'
import {createIntl, createIntlCache} from 'react-intl'
import {afterAll, vi} from 'vitest'

import en from '~/locale/en/translations.json'
import * as translation from '~/translate'

// The real English catalogue for the wording a test reads, formatted by an Intl instance of its own: nothing is installed
// in translate.jsx and the Moment locale is untouched, so it leaves nothing behind in a shared worker. Restored at file
// teardown.
export const useEnglishCatalog = () => {
    const intl = createIntl({locale: 'en', messages: flatten(en)}, createIntlCache())
    const keyOf = id => String([id].flat(Infinity).join('.'))
    const stringValues = values => _.transform(values, (result, value, key) =>
        result[key] = _.isString(value) ? value : JSON.stringify(value)
    )
    const spies = [
        vi.spyOn(translation, 'msg').mockImplementation((id, values = {}) =>
            intl.formatMessage({id: keyOf(id), defaultMessage: keyOf(id)}, stringValues(values))),
        vi.spyOn(translation, 'richMsg').mockImplementation((id, values = {}) =>
            intl.formatMessage({id: keyOf(id), defaultMessage: keyOf(id)}, values))
    ]
    afterAll(() => spies.forEach(spy => spy.mockRestore()))
}
