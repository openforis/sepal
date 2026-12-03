import PropTypes from 'prop-types'
import React from 'react'

import {RecipeFormPanel, recipeFormPanel} from '~/app/home/body/process/recipeFormPanel'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import {msg} from '~/translate'
import {mathOptions} from '~/widget/codeEditor/mathOptions'
import {Form} from '~/widget/form'
import {PanelSections} from '~/widget/panelSections'

import {calculationBands} from '../../calculationBands'
import {newVariableName} from '../../variableName'
import styles from './calculation.module.css'
import {ExpressionSection} from './expressionSection'
import {FunctionSection} from './functionSection'
import {SectionSelection} from './sectionSelection'

const fields = {
    otherNames: new Form.Field(),
    imageId: new Form.Field(),
    section: new Form.Field()
        .notBlank(),
    name: new Form.Field()
        .notBlank()
        .match(/^[a-zA-Z_][a-zA-Z0-9_]{0,29}$/, 'process.bandMath.panel.bandNames.invalidFormat')
        .predicate(
            (name, {otherNames}) => !otherNames.includes(name),
            'process.bandMath.duplicateName'
        )
        .predicate(
            name => !mathOptions(msg).map(({name}) => name).includes(name),
            'process.bandMath.invalidName'
        ),
    reducer: new Form.Field()
        .skip((_value, {section}) => section !== 'FUNCTION')
        .notBlank(),
    expression: new Form.Field()
        .skip((_value, {section}) => section !== 'EXPRESSION')
        .notBlank(),
    bandRenameStrategy: new Form.Field()
        .skip((_value, {section, usedBands}) => section !== 'EXPRESSION' || usedBands.length < 1)
        .notBlank(),
    regex: new Form.Field()
        .skip((_value, {section, usedBands, bandRenameStrategy}) => section !== 'EXPRESSION' || usedBands.length < 1 || bandRenameStrategy !== 'REGEX')
        .notBlank(),
    bandRename: new Form.Field()
        .skip((_value, {section, usedBands, bandRenameStrategy}) => section !== 'EXPRESSION' || usedBands.length < 1 || bandRenameStrategy !== 'REGEX')
        .notBlank(),
    defaultBandName: new Form.Field(),
    bandName: new Form.Field(),
    bandId: new Form.Field(),
    usedBands: new Form.Field()
        .notEmpty(),
    includedBands: new Form.Field()
        .skip((_value, {section}) => section !== 'EXPRESSION')
        .notEmpty(),
    dataType: new Form.Field()
        .notEmpty(),
}

const mapRecipeToProps = recipe => ({
    recipeId: recipe.id,
    images: selectFrom(recipe, 'model.inputImagery.images'),
    calculations: selectFrom(recipe, 'model.calculations.calculations') || [],
})

class _Calculation extends React.Component {
    constructor(props) {
        super(props)
    }

    render() {
        const {inputs} = this.props
        const sections = [
            {
                component: <SectionSelection section={inputs.section}/>
            },
            {
                value: 'FUNCTION',
                label: msg('process.bandMath.panel.calculations.function.title'),
                title: msg('process.bandMath.panel.calculations.function.title'),
                component: <FunctionSection inputs={inputs}/>
            },
            {
                value: 'EXPRESSION',
                label: msg('process.bandMath.panel.calculations.expression.title'),
                title: msg('process.bandMath.panel.calculations.expression.title'),
                component: <ExpressionSection inputs={inputs}/>
            }
        ]

        return (
            <RecipeFormPanel
                className={styles.panel}
                placement='modal'>
                <PanelSections
                    inputs={inputs}
                    shared={['imageId', 'dataType', 'name', 'otherNames']}
                    sections={sections}
                    selected={inputs.section}
                    icon='calculator'
                    label={msg('process.bandMath.panel.calculations.sections.title')}
                    defaultButtons={<Form.PanelButtons/>}
                />
            </RecipeFormPanel>
        )
    }

    componentDidMount() {
        this.setName()
        this.setOtherNames()
        this.setCalculationId()
        this.setDataType()
    }

    setCalculationId() {
        const {inputs, activatable: {imageId}} = this.props
        if (!inputs.imageId.value) {
            inputs.imageId.set(imageId)
        }
    }

    setName() {
        const {images, calculations, inputs: {name}} = this.props
        if (!name.value) {
            name.set(newVariableName('c', {images, calculations}))
        }
    }

    setOtherNames() {
        const {images, calculations, inputs: {otherNames}, activatable: {imageId}} = this.props
        if (!otherNames.value) {
            const imageNames = images
                .map(({name}) => name)
            const otherCalculationNames = calculations
                .filter(calculation => calculation.imageId !== imageId)
                .map(({name}) => name)
            otherNames.set([...imageNames, ...otherCalculationNames])
        }
    }

    setDataType() {
        const {inputs: {dataType}} = this.props
        if (!dataType.value) {
            dataType.set('auto')
        }
    }
}

const modelToValues = model => {
    const values = {
        imageId: model.imageId,
        name: model.name,
        section: model.type || 'SELECTION',
        dataType: model.dataType,
        usedBands: model.usedBands,
        reducer: model.reducer,
        expression: model.expression,
        bandName: model.bandName,
        bandId: model.type === 'FUNCTION' ? model.includedBands?.[0]?.id : undefined,
        bandRenameStrategy: model.bandRenameStrategy,
        regex: model.regex,
        bandRename: model.bandRename,
    }
    return values
}

const valuesToModel = values => {
    const includedBands = calculationBands(values)
    const model = {
        imageId: values.imageId,
        name: values.name,
        type: values.section,
        dataType: values.dataType,
        usedBands: values.usedBands,
        reducer: values.reducer,
        expression: values.expression,
        includedBands,
        bandName: values.bandName,
        bandRenameStrategy: values.bandRenameStrategy,
        regex: values.regex,
        bandRename: values.bandRename,
    }
    return model
}

const policy = () => ({_: 'allow'})
const panelOptions = {
    id: 'calculation',
    path: props => {
        const imageId = selectFrom(props, 'activatable.imageId')
        return imageId ? ['calculations.calculations', {imageId}] : null
    },
    fields,
    valuesToModel,
    modelToValues,
    mapRecipeToProps,
    policy
}

export const Calculation = compose(
    _Calculation,
    recipeFormPanel(panelOptions)
)

Calculation.propTypes = {
    onChange: PropTypes.func
}
