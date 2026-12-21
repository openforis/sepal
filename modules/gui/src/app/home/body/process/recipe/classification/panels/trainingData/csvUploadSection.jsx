import PropTypes from 'prop-types'
import React from 'react'

import {parseCsv$} from '~/csv'
import {msg} from '~/translate'
import {FileSelect} from '~/widget/fileSelect'
import {Icon} from '~/widget/icon'
import {Notifications} from '~/widget/notifications'
import {Widget} from '~/widget/widget'

import styles from './csvUploadSection.module.css'

export class CsvUploadSection extends React.Component {
    render() {
        const {stream, inputs: {name}} = this.props
        return (
            <Widget label={msg('process.classification.panel.trainingData.form.csvUpload.file.label')}>
                <FileSelect
                    single
                    onSelect={file => this.onSelect(file)}>
                    {name.value
                        ? <div className={styles.name}>
                            {stream('LOAD_CSV_ROWS').active
                                ? <Icon name='spinner' className={styles.spinner}/>
                                : null}
                            {name.value}
                        </div>
                        : null
                    }
                </FileSelect>
            </Widget>
        )
    }

    onSelect(file) {
        const {stream, inputs: {name, inputData, columns}} = this.props
        name.set(file.name)
        inputData.set(null)
        columns.set(null)
        stream('LOAD_CSV_ROWS',
            parseCsv$(file),
            ({rows, columns: csvColumns}) => {
                inputData.set(rows)
                columns.set(csvColumns)
            },
            error => Notifications.error({message: error.message})
        )
    }
}

CsvUploadSection.propTypes = {
    children: PropTypes.any,
    inputs: PropTypes.object
}
