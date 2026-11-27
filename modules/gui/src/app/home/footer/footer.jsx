import {msg} from '~/translate'
import {Button} from '~/widget/button'
import {ButtonGroup} from '~/widget/buttonGroup'
import {CopyButton} from '~/widget/copyButton'
import {Layout} from '~/widget/layout'
import {WebSocketConnectionIndicator} from '~/widget/webSocketIndicator'

import {MessagesButton} from '../messages/messages'
import {guiVersion} from '../monitoring/versionCheck'
import {UsageButton} from '../user/usage'
import {UserDetailsButton} from '../user/userDetails'
import styles from './footer.module.css'

export const Footer = ({className}) => {
    return (
        <div className={className}>
            <div className={styles.footer}>
                <ButtonGroup layout='horizontal-nowrap' spacing='tight'>
                    <Title/>
                    <Copyright/>
                </ButtonGroup>
                <div>
                    <ButtonGroup layout='horizontal-nowrap' spacing='tight'>
                        <WebSocketConnectionIndicator/>
                        <MessagesButton/>
                        <UsageButton/>
                        <UserDetailsButton/>
                    </ButtonGroup>
                </div>
            </div>
        </div>
    )
}

Footer.propTypes = {}

const Title = () => {
    const wikiURL = 'https://github.com/openforis/sepal'
    const version = guiVersion()

    const tooltip =
        <Layout type='horizontal-nowrap'>
            <div>{msg('footer.version')}</div>
            <ButtonGroup layout='horizontal-nowrap' spacing='tight'>
                <div>{version || '?'}</div>
                <CopyButton
                    value={version}
                    chromeless
                    shape='circle'
                    icon='copy'
                    disabled={!version}
                />
            </ButtonGroup>
        </Layout>

    return (
        <Button
            chromeless
            look='transparent'
            air='less'
            additionalClassName={styles.title}
            linkUrl={wikiURL}
            linkTarget='sepal-wiki'
            label='SEPAL'
            tooltip={tooltip}/>
    )
}

const Copyright = () => {
    const thisYear = new Date().getFullYear()
    return <span className={styles.copyright}>&copy;{thisYear}</span>
}

