// The current catalogue speaks when it has the key; English supplies the wording otherwise.
export const formatRichMessage = (intl, intlEn, key, values) => {
    const formatter = Object.hasOwn(intl.messages, key) ? intl : intlEn
    return formatter.formatMessage({id: key, defaultMessage: key}, values)
}
