import {flatten} from 'flat'
import {createIntl, createIntlCache} from 'react-intl'
import {describe, expect, it} from 'vitest'

import {formatRichMessage} from '~/formatRichMessage'
import en from '~/locale/en/translations.json'
import fr from '~/locale/fr/translations.json'

const KEY = 'process.classification.panel.trainingData.reusedRecipe.repair'
const VALUES = {recipes: 'Provider, Other', count: 2}
const ENGLISH = 'Fix the problems in Provider, Other, or select another recipe.'

const catalogue = (locale, translations) => createIntl({locale, messages: flatten(translations)}, createIntlCache())

describe('a rich message', () => {
    it('is said in English, its plural argument preserved, when the current catalogue lacks it', () => {
        const french = catalogue('fr', fr)
        expect(Object.hasOwn(french.messages, KEY)).toBe(false)

        expect(formatRichMessage(french, catalogue('en', en), KEY, VALUES)).toBe(ENGLISH)
    })

    it('is said by the current catalogue when it has the key', () => {
        const french = createIntl({locale: 'fr', messages: {...flatten(fr), [KEY]: 'Corrigez {recipes}'}}, createIntlCache())

        expect(formatRichMessage(french, catalogue('en', en), KEY, VALUES)).toBe('Corrigez Provider, Other')
    })
})
