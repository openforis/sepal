import {map, switchMap, tap} from 'rxjs'

import {actionBuilder} from '~/action-builder'
import api from '~/apiRegistry'
import {parseCsv$} from '~/csv'

export const ceoLogout = () =>
    actionBuilder('RESET_CEO_TOKEN')
        .del('ceo')
        .dispatch()
        
export const ceoLogin$ = ({email, password}) => {
    return api.ceoGateway.login$({email, password}).pipe(
        tap(({sessionCookie}) =>
            actionBuilder('SET_CEO_TOKEN')
                .set('ceo.session.token', sessionCookie)
                .dispatch()
        )
    )
}

export const loadInstitutions$ = token => {
    return api.ceoGateway.getUserAdminInstitutions$({
        token: token,
    }).pipe(
        map(institutions => institutions.map(({id, name}) => ({
            value: id,
            label: name
        }))),
        tap(institutions => {
            actionBuilder('SET_INSTITUTIONS', {institutions})
                .set('ceo.data.institutions', institutions)
                .dispatch()
        })
    )
}

export const loadInstitutionProjects$ = (token, institutionId) => {
    return api.ceoGateway.getInstitutionProjects$({
        token: token,
        institutionId: institutionId
    }).pipe(
        map(projects => projects.map(({id, name}) => ({value: id, label: name}))),
        tap(projects =>
            actionBuilder('SET_PROJECTS', {projects})
                .set('ceo.data.projects', projects)
                .dispatch()
        )
    )
}

export const loadProjectData$ = (token, projectId, csvType) =>
    api.ceoGateway.getProjectData$({
        token: token,
        projectId: projectId,
        csvType: csvType
    }).pipe(switchMap(parseCsv$))
