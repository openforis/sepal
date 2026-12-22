import PropTypes from 'prop-types'
import React from 'react'

import {radarPolarisations, SENTINEL_1} from '#sepal/recipe/radar/sensors'
import {compose} from '~/compose'
import {msg} from '~/translate'
import {withActivators} from '~/widget/activation/activator'
import {Form} from '~/widget/form'
import {Layout} from '~/widget/layout'

import {modalSubformPanel} from './modalSubformPanel'
import styles from './options.module.css'
import {SubformDetails} from './subformDetails'

const KERNEL_SIZES = [3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25]
const STRONG_SCATTERER_FIELDS = ['strongScattererValue1', 'strongScattererValue2']

const _SpatialSpeckleFilterOptions = ({
    sensor,
    spatialSpeckleFilter,
    showStrongScatterers = true,
    inputs,
    activator: {activatables: {spatialSpeckleFilterOptions}}
}) => {
    const names = filterFields({spatialSpeckleFilter, inputs, showStrongScatterers})
    const editable = names.some(name => !inputs[name].referenceOwned)
    const bands = radarPolarisations(sensor ?? SENTINEL_1)
    const thresholds = Object.fromEntries(STRONG_SCATTERER_FIELDS.map((name, index) => {
        const band = bands[index]
        return [name, {
            label: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScattererThreshold.label', {band}),
            tooltip: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScattererThreshold.tooltip', {band})
        }]
    }))
    const fields = names.map(name => {
        const label = thresholds[name]?.label ?? msg(['process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions', name, 'label'])
        return {label, tooltip: inputs[name].presentation?.(label).tooltip, value: inputs[name].value}
    })
    return (
        <React.Fragment>
            <SubformDetails
                fields={fields}
                onClick={editable ? () => spatialSpeckleFilterOptions.activate() : undefined}/>
            {editable ? (
                <SpatialSpeckleFilterOptionsPanel
                    spatialSpeckleFilter={spatialSpeckleFilter}
                    showStrongScatterers={showStrongScatterers}
                    thresholds={thresholds}
                    inputsToUpdate={inputs}/>
            ) : null}
        </React.Fragment>
    )
}

export const SpatialSpeckleFilterOptions = compose(
    _SpatialSpeckleFilterOptions,
    withActivators('spatialSpeckleFilterOptions')
)

const filterFields = ({spatialSpeckleFilter, inputs, showStrongScatterers = true}) => [
    (['BOXCAR', 'GAMMA_MAP', 'LEE_SIGMA', 'LEE'].includes(spatialSpeckleFilter) ? ['kernelSize'] : []),
    (spatialSpeckleFilter === 'LEE_SIGMA' ? ['sigma'] : []),
    (spatialSpeckleFilter === 'SNIC' ? ['snicSize', 'snicCompactness'] : []),
    (spatialSpeckleFilter !== 'NONE' && showStrongScatterers ? ['strongScatterers'] : []),
    (spatialSpeckleFilter !== 'NONE' && (!showStrongScatterers || inputs.strongScatterers?.value === 'RETAIN') ? STRONG_SCATTERER_FIELDS : []),
].flat()

SpatialSpeckleFilterOptions.propTypes = {
    inputs: PropTypes.shape({
        kernelSize: PropTypes.object.isRequired,
        sigma: PropTypes.object.isRequired,
        snicCompactness: PropTypes.object.isRequired,
        snicSize: PropTypes.object.isRequired,
        strongScatterers: PropTypes.object.isRequired,
        strongScattererValue1: PropTypes.object.isRequired,
        strongScattererValue2: PropTypes.object.isRequired,
    }).isRequired,
    sensor: PropTypes.string,
    spatialSpeckleFilter: PropTypes.any.isRequired,
    showStrongScatterers: PropTypes.bool,
}

const fields = {
    kernelSize: new Form.Field()
        .notBlank()
        .number(),
    sigma: new Form.Field()
        .notBlank()
        .number(),
    strongScatterers: new Form.Field()
        .notBlank(),
    strongScattererValue1: new Form.Field()
        .notBlank()
        .number(),
    strongScattererValue2: new Form.Field()
        .notBlank()
        .number(),
    snicSize: new Form.Field()
        .notBlank()
        .number(),
    snicCompactness: new Form.Field()
        .notBlank()
        .number(),
}

class _SpatialSpeckleFilterOptionsPanel extends React.Component {
    render() {
        const {spatialSpeckleFilter, showStrongScatterers, inputs} = this.props
        const fields = filterFields({spatialSpeckleFilter, showStrongScatterers, inputs})
        
        return (
            <Layout>
                {fields.includes('kernelSize') ? this.renderKernelSize() : null}
                {fields.includes('sigma') ? this.renderSigma() : null}
                {fields.includes('snicSize') ? this.renderSnicOptions() : null}
                {fields.includes('strongScatterers') ? this.renderStrongScatterers() : null}
                {fields.includes('strongScattererValue1') ? this.renderStrongScattererValues() : null}
            </Layout>
        )
    }

    renderKernelSize() {
        const {inputs: {kernelSize}} = this.props
        return (
            <Form.Slider
                label={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.kernelSize.label')}
                input={kernelSize}
                {...kernelSize.presentation?.(msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.kernelSize.label'))}
                minValue={KERNEL_SIZES[0]}
                maxValue={KERNEL_SIZES[KERNEL_SIZES.length - 1]}
                ticks={KERNEL_SIZES}
                snap
            />
        )
    }

    renderSigma() {
        const {inputs: {sigma}} = this.props
        return (
            <Form.Slider
                label={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.sigma.label')}
                input={sigma}
                {...sigma.presentation?.(msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.sigma.label'))}
                minValue={0.5}
                maxValue={0.95}
                ticks={[0.5, 0.6, 0.7, 0.8, 0.9, 0.95]}
                decimals={2}
                snap
            />
        )
    }

    renderStrongScatterers() {
        const {inputs: {strongScatterers}} = this.props
        const options = [
            {
                value: 'RETAIN',
                label: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.retain.label'),
                tooltip: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.retain.tooltip')
            },
            {
                value: 'FILTER',
                label: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.filter.label'),
                tooltip: msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.filter.tooltip')
            }
        ]
        return (
            <Form.Buttons
                label={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.label')}
                input={strongScatterers}
                {...strongScatterers.presentation?.(msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.label'))}
                options={options}
            />
        )
    }

    renderStrongScattererValues() {
        const {inputs, thresholds} = this.props
        return (
            <Layout type='horizontal-nowrap'>
                {Object.entries(thresholds).map(([name, {label, tooltip}]) => (
                    <Form.Input
                        key={name}
                        label={label}
                        tooltip={tooltip}
                        input={inputs[name]}
                        {...inputs[name].presentation?.(label, tooltip)}/>
                ))}
            </Layout>
        )
    }

    renderSnicOptions() {
        const {inputs: {snicSize, snicCompactness}} = this.props
        return (
            <Layout>
                <Form.Slider
                    label={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicSize.label')}
                    tooltip={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicSize.tooltip')}
                    input={snicSize}
                    {...snicSize.presentation?.(msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicSize.label'), msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicSize.tooltip'))}
                    minValue={3}
                    maxValue={15}
                    ticks={KERNEL_SIZES}
                    snap
                />
                <Form.Slider
                    label={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicCompactness.label')}
                    tooltip={msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicCompactness.tooltip')}
                    input={snicCompactness}
                    {...snicCompactness.presentation?.(msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicCompactness.label'), msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicCompactness.tooltip'))}
                    minValue={0}
                    maxValue={2}
                    scale='log'
                    ticks={[0, 0.15, 0.4, 0.7, 1, 1.5, 2]}
                    decimals={2}
                    info={value =>
                        msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.snicCompactness.value', {value})
                    }
                />
            </Layout>
        )
    }
}

const SpatialSpeckleFilterOptionsPanel = compose(
    _SpatialSpeckleFilterOptionsPanel,
    modalSubformPanel({
        id: 'spatialSpeckleFilterOptions',
        fields,
        toTitle: () => msg('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.title'),
        toClassName: () => styles.spatialSpeckleFilterOptionsPanel,
    })
)

