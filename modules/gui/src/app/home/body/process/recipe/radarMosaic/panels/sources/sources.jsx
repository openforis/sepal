import {RADAR_SENSORS} from '#sepal/recipe/radar/sensors'
import {radarMosaicSensor} from '#sepal/recipe/type/radarMosaic'
import {RecipeFormPanel, recipeFormPanel} from '~/app/home/body/process/recipeFormPanel'
import {compose} from '~/compose'
import {msg} from '~/translate'
import {Form} from '~/widget/form'
import {Layout} from '~/widget/layout'
import {Panel} from '~/widget/panel/panel'

import {defaultModel} from '../../radarMosaicRecipe'
import styles from './sources.module.css'

const fields = {
    sensor: new Form.Field()
        .predicate(sensor => RADAR_SENSORS.includes(sensor), 'process.radarMosaic.panel.sources.form.required')
}

const mapRecipeToProps = recipe => ({model: recipe.model.sources ?? defaultModel.sources})

const modelToValues = sources => ({sensor: radarMosaicSensor({sources})})

const _Sources = ({form, inputs: {sensor}}) => (
    <RecipeFormPanel className={styles.panel} placement='bottom-right'>
        <Panel.Header
            icon='satellite-dish'
            title={msg('process.radarMosaic.panel.sources.title')}/>
        <Panel.Content>
            <Layout>
                <Form.Buttons
                    label={msg('process.radarMosaic.panel.sources.form.sensor.label')}
                    input={sensor}
                    errorMessage={form.getErrorMessage(sensor)}
                    options={RADAR_SENSORS.map(value => ({
                        value,
                        label: msg(['sources.dataSets', value, 'label']),
                        tooltip: msg(['sources.dataSets', value, 'tooltip'])
                    }))}/>
            </Layout>
        </Panel.Content>
        <Form.PanelButtons/>
    </RecipeFormPanel>
)

export const Sources = compose(
    _Sources,
    recipeFormPanel({id: 'sources', fields, mapRecipeToProps, modelToValues})
)
