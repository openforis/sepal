// The running gui's version: a fingerprint of its built files, which the image build fills into the page. The Vite dev
// server leaves the placeholder, so there the gui has none.
export const guiVersion = () => {
    const version = window._sepal_global_?.version
    return isVersion(version) ? version : undefined
}

const isVersion = value =>
    typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)
