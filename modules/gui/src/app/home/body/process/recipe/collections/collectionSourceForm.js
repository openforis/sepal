import {switchCollectionSource} from '~/sources'

// The open form owns its draft. Only an accepted submission can carry it to another wizard step.
export class CollectionSourceForm {
    #draft
    #appliedStepValues
    #defaults
    #bandField
    #multiple

    constructor({panelWizard, defaults, bandField, multiple = false}) {
        this.#appliedStepValues = panelWizard?.appliedStepValues
        this.#draft = this.#appliedStepValues?.get('sources')
        this.#defaults = defaults
        this.#bandField = bandField
        this.#multiple = multiple
    }

    select(inputs, target, period, options) {
        const {dataSetType, dataSets, [this.#bandField]: band, asset, validAsset} = inputs
        const {selection, draft} = switchCollectionSource({
            current: {
                type: dataSetType.value,
                dataSets: asList(dataSets.value),
                bands: asList(band.value),
                asset: asset?.value
            },
            target,
            draft: this.#draft,
            defaults: this.#defaults,
            period,
            options
        })
        this.#draft = draft
        dataSets.set(selection.type === 'OPTICAL' ? selection.dataSets : selection.dataSets[0] ?? null)
        band.set(this.#multiple ? selection.bands : selection.bands[0] ?? '', {validate: false})
        // The restored asset's catalog lookup precedes the picker's loading callback.
        validAsset?.setInitialValue('')
        asset?.set(selection.asset ?? null)
    }

    save = () => {
        if (this.#draft) {
            this.#appliedStepValues?.set('sources', this.#draft)
        }
    }
}

const asList = value => [value ?? []].flat().filter(Boolean)
