import {useEffect, useState} from 'react'

import {useSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {guiVersion} from '~/version'
import {Button} from '~/widget/button'
import {ButtonGroup} from '~/widget/buttonGroup'
import {CopyButton} from '~/widget/copyButton'
import {Layout} from '~/widget/layout'
import {isMobile} from '~/widget/userAgent'
import {WebSocketConnectionIndicator} from '~/widget/webSocketIndicator'

import {MessagesButton} from '../messages/messages'
import {UsageButton} from '../user/usage'
import {UserDetailsButton} from '../user/userDetails'
import styles from './footer.module.css'
import {jenkinsBuildUrl, release$} from './release'

const REPOSITORY_URL = 'https://github.com/openforis/sepal'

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
    const {buildNumber, gitCommit} = useRelease()
    const gitShortCommit = gitCommit && `${gitCommit.substring(0, 10)}...`
    const version = guiVersion()

    const tooltip =
        <Layout type='vertical' spacing='none'>
            <Layout type='horizontal-nowrap'>
                <div>{msg('footer.buildNumber')}</div>
                <ButtonGroup layout='horizontal-nowrap' spacing='tight'>
                    <Button
                        chromeless
                        shape='pill'
                        linkUrl={buildNumber && jenkinsBuildUrl(buildNumber)}
                        linkTarget='jenkins'
                        disabled={!buildNumber}
                        label={buildNumber || '?'}
                    />
                    <CopyButton
                        value={buildNumber}
                        chromeless
                        shape='circle'
                        icon='copy'
                        disabled={!buildNumber}
                    />
                </ButtonGroup>
            </Layout>
            <Layout type='horizontal-nowrap'>
                <div>{msg('footer.gitCommit')}</div>
                <ButtonGroup layout='horizontal-nowrap' spacing='tight'>
                    <Button
                        chromeless
                        shape='pill'
                        linkUrl={`${REPOSITORY_URL}/tree/${gitCommit}`}
                        linkTarget='github'
                        disabled={!gitCommit}
                        label={gitShortCommit || '?'}
                    />
                    <CopyButton
                        value={gitCommit}
                        chromeless
                        shape='circle'
                        icon='copy'
                        disabled={!gitCommit}
                    />
                </ButtonGroup>
            </Layout>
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
            <Layout type='horizontal-nowrap'>
                <div>{msg('footer.sourceCode')}</div>
                <Button
                    chromeless
                    look='apply'
                    shape='pill'
                    icon='github'
                    iconType='brands'
                    linkUrl={REPOSITORY_URL}
                    linkTarget='github'
                    label='GitHub'
                />
            </Layout>
        </Layout>

    return (
        <Button
            chromeless
            look='transparent'
            air='less'
            additionalClassName={styles.title}
            linkUrl={isMobile() ? undefined : REPOSITORY_URL}
            linkTarget='github'
            label='SEPAL'
            tooltip={tooltip}/>
    )
}

const Copyright = () => {
    const thisYear = new Date().getFullYear()
    return <span className={styles.copyright}>&copy;{thisYear}</span>
}

const useRelease = () => {
    const [release, setRelease] = useState({})
    const [addSubscriptions] = useSubscriptions()
    useEffect(() => {
        addSubscriptions(release$().subscribe(setRelease))
    }, [addSubscriptions])
    return release
}
