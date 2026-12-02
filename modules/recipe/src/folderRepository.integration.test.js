import assert from 'node:assert/strict'
import {join} from 'node:path'
import {after, before, beforeEach, describe, test} from 'node:test'

import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'
import {createTestDb} from '#sepal/testSupport/db/testDb'

import {aBranch, aFolder, ANOTHER_OWNER, OWNER, removeFromList} from '../test/recipeBuilders.js'
import {FolderRepository} from './folderRepository.js'
import {PlacementRepository} from './placementRepository.js'

// Mocked SQL cannot prove that the conditional update is atomic under concurrent Postgres writers.

describe('folder repository', () => {
    let testDb
    let folderRepository
    let placementRepository

    before(async () => {
        configureNoLogging()
        testDb = await createTestDb({name: 'folderrepository', migrations: MIGRATIONS_PATH})
        folderRepository = new FolderRepository(testDb.db)
        placementRepository = new PlacementRepository(testDb.db)
    })

    beforeEach(() => testDb.reset())

    after(() => testDb?.remove())

    describe('listFolders', () => {
        test('leaves out a folder below a removed one', async () => {
            const top = await storedFolder({id: 'top', name: 'Top'})
            const removed = await storedFolder({id: 'removed', name: 'Removed', parentId: top.id})
            await storedFolder({id: 'below', name: 'Below', parentId: removed.id})
            await placementRepository.removeItems({
                owner: OWNER, folders: [{id: removed.id, name: removed.name, parentId: removed.parentId}], recipes: []
            })

            const folders = await folderRepository.listFolders(OWNER)

            assert.deepEqual(folders, [top])
        })
    })

    describe('createFolder', () => {
        test('refuses a hidden parent', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)

            const result = await folderRepository.createFolder(aFolder({id: 'child', parentId: deep.id}))

            assert.deepEqual(result, {outcome: 'parentNotFound'})
        })

        test('answers exists for the id of a removed folder', async () => {
            const folder = await storedFolder()
            await removeFromList(placementRepository, folder)

            const result = await folderRepository.createFolder(aFolder({id: folder.id, name: 'Another name'}))

            assert.deepEqual(result, {outcome: 'exists'})
        })

        test('lets a new folder take the name of a removed sibling', async () => {
            const parent = await storedFolder({id: 'parent', name: 'Parent'})
            const kenya = await storedFolder({id: 'kenya', name: 'Kenya', parentId: parent.id})
            await removeFromList(placementRepository, kenya)

            const result = await folderRepository.createFolder(
                aFolder({id: 'kenya-2', name: 'Kenya', parentId: parent.id})
            )

            assert.deepEqual(result, {outcome: 'created'})
        })

        test('creates a folder at the root and under a parent the owner has', async () => {
            const parent = aFolder({id: 'parent-folder', name: 'Parent'})
            const child = aFolder({id: 'child-folder', name: 'Child', parentId: parent.id})

            const results = [await folderRepository.createFolder(parent), await folderRepository.createFolder(child)]

            assert.deepEqual(results, [{outcome: 'created'}, {outcome: 'created'}])
            const folders = await folderRepository.listFolders(OWNER)
            assert.equal(folders.find(({id}) => id === parent.id).parentId, null)
            assert.equal(folders.find(({id}) => id === child.id).parentId, parent.id)
        })

        test('refuses an id that already exists, for any owner', async () => {
            const folder = aFolder()
            await folderRepository.createFolder(folder)

            const byOwner = await folderRepository.createFolder({...folder, name: 'Again'})
            const byAnother = await folderRepository.createFolder({...folder, owner: ANOTHER_OWNER, name: 'Hijacked'})

            assert.deepEqual([byOwner, byAnother], [{outcome: 'exists'}, {outcome: 'exists'}])
            assert.deepEqual(await folderRepository.listFolders(OWNER), [{
                id: folder.id, username: OWNER, name: folder.name, parentId: null,
                defaultAssetFolder: null, defaultWorkspaceFolder: null
            }])
            assert.deepEqual(await folderRepository.listFolders(ANOTHER_OWNER), [])
        })

        test('refuses a parent the owner does not have', async () => {
            await folderRepository.createFolder(aFolder({id: 'foreign-parent', owner: ANOTHER_OWNER}))

            const missing = await folderRepository.createFolder(aFolder({parentId: 'no-such-folder'}))
            const foreign = await folderRepository.createFolder(aFolder({parentId: 'foreign-parent'}))

            assert.deepEqual([missing, foreign], [{outcome: 'parentNotFound'}, {outcome: 'parentNotFound'}])
            assert.deepEqual(await folderRepository.listFolders(OWNER), [])
        })

        test('refuses a name a sibling has, ignoring case and surrounding spaces', async () => {
            const parent = aFolder({id: 'parent-folder', name: 'Parent'})
            const other = aFolder({id: 'other-folder', name: 'Other'})
            await folderRepository.createFolder(parent)
            await folderRepository.createFolder(other)
            await folderRepository.createFolder(aFolder({id: 'kenya', name: 'Kenya', parentId: parent.id}))

            const sibling = await folderRepository.createFolder(aFolder({id: 'kenya-2', name: ' kenya ', parentId: parent.id}))
            const elsewhere = await folderRepository.createFolder(aFolder({id: 'kenya-3', name: ' kenya ', parentId: other.id}))

            assert.deepEqual([sibling, elsewhere], [{outcome: 'nameTaken'}, {outcome: 'created'}])
        })

        test('treats accented names as different siblings', async () => {
            const first = await folderRepository.createFolder(aFolder({id: 'peru', name: 'Peru'}))
            const second = await folderRepository.createFolder(aFolder({id: 'peru-accent', name: 'Perú'}))

            assert.deepEqual([first, second], [{outcome: 'created'}, {outcome: 'created'}])
        })

        test('keeps the defaults a create carries', async () => {
            const folder = aFolder({defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'workspace'})

            await folderRepository.createFolder(folder)

            const [stored] = await folderRepository.listFolders(OWNER)
            assert.equal(stored.defaultAssetFolder, 'assets')
            assert.equal(stored.defaultWorkspaceFolder, 'workspace')
        })

        test('stores a lowercase owner and the trimmed name', async () => {
            const folder = aFolder({owner: 'Alice', name: ' Spaced '})

            await folderRepository.createFolder(folder)

            const [stored] = await folderRepository.listFolders('Alice')
            assert.equal(stored.username, 'alice')
            assert.equal(stored.name, 'Spaced')
        })

        // POST /folder lets through 255 characters, so the column must hold that many of the widest kind.
        test('stores a name of 255 four-byte characters', async () => {
            const folder = aFolder({name: '🌍'.repeat(255)})

            await folderRepository.createFolder(folder)

            const [stored] = await folderRepository.listFolders(OWNER)
            assert.equal(stored.name, folder.name)
        })
    })

    describe('updateFolder', () => {
        test('renames when the stored name is the from value', async () => {
            const folder = await storedFolder({name: 'Kenya'})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, name: {from: 'Kenya', to: 'Uganda'}
            })

            assert.deepEqual(result, {outcome: 'updated'})
            assert.equal((await folderNamed(folder.id)).name, 'Uganda')
        })

        test('counts a rename to the stored name as updated', async () => {
            const folder = await storedFolder({name: 'Kenya'})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, name: {from: 'Kenya', to: 'Kenya'}
            })

            assert.deepEqual(result, {outcome: 'updated'})
        })

        test('refuses a rename whose from differs only in case', async () => {
            const folder = await storedFolder({name: 'KENYA'})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, name: {from: 'Kenya', to: 'Uganda'}
            })

            assert.deepEqual(result, {outcome: 'changed', current: {name: 'KENYA', parentId: null}})
            assert.equal((await folderNamed(folder.id)).name, 'KENYA')
        })

        test('reports the current parent when the from parent is stale', async () => {
            const kenya = await storedFolder({id: 'kenya', name: 'Kenya'})
            const folder = await storedFolder({name: 'Nairobi', parentId: kenya.id})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, parentId: {from: null, to: kenya.id}
            })

            assert.deepEqual(result, {outcome: 'changed', current: {name: 'Nairobi', parentId: kenya.id}})
        })

        test('applies a rename and a move of the same folder made from different starting points', async () => {
            const target = await storedFolder({id: 'target', name: 'Target'})
            const folder = await storedFolder({name: 'A'})

            const renamed = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, name: {from: 'A', to: 'B'}
            })
            const moved = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, parentId: {from: null, to: target.id}
            })

            assert.deepEqual([renamed, moved], [{outcome: 'updated'}, {outcome: 'updated'}])
            const stored = await folderNamed(folder.id)
            assert.deepEqual([stored.name, stored.parentId], ['B', target.id])
        })

        test('refuses moving a folder into its own subtree', async () => {
            const parent = await storedFolder({id: 'parent', name: 'Parent'})
            const child = await storedFolder({id: 'child', name: 'Child', parentId: parent.id})

            const result = await folderRepository.updateFolder({
                id: parent.id, owner: OWNER, parentId: {from: null, to: child.id}
            })

            assert.deepEqual(result, {outcome: 'cycle'})
        })

        test('refuses a parent the owner does not have', async () => {
            const folder = await storedFolder()
            await storedFolder({id: 'foreign-parent', name: 'Foreign', owner: ANOTHER_OWNER})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, parentId: {from: null, to: 'foreign-parent'}
            })

            assert.deepEqual(result, {outcome: 'parentNotFound'})
        })

        test('refuses a name a sibling at the destination has', async () => {
            const parent = await storedFolder({id: 'parent', name: 'Parent'})
            await storedFolder({id: 'taken', name: 'Kenya', parentId: parent.id})
            const renamed = await storedFolder({id: 'to-rename', name: 'Other', parentId: parent.id})
            const moved = await storedFolder({id: 'to-move', name: ' kenya '})

            const rename = await folderRepository.updateFolder({
                id: renamed.id, owner: OWNER, name: {from: 'Other', to: 'KENYA'}
            })
            const move = await folderRepository.updateFolder({
                id: moved.id, owner: OWNER, parentId: {from: null, to: parent.id}
            })

            assert.deepEqual([rename, move], [{outcome: 'nameTaken'}, {outcome: 'nameTaken'}])
        })

        test('refuses a name a sibling at the root has', async () => {
            await storedFolder({id: 'taken', name: 'Kenya'})
            const folder = await storedFolder({name: 'Other'})

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, name: {from: 'Other', to: 'kenya'}
            })

            assert.deepEqual(result, {outcome: 'nameTaken'})
        })

        test('reports a folder that is gone or foreign as notFound', async () => {
            const foreign = await storedFolder({owner: ANOTHER_OWNER})

            const gone = await folderRepository.updateFolder({
                id: 'no-such-folder', owner: OWNER, name: {from: 'A', to: 'B'}
            })
            const notOwned = await folderRepository.updateFolder({
                id: foreign.id, owner: OWNER, name: {from: foreign.name, to: 'B'}
            })

            assert.deepEqual([gone, notOwned], [{outcome: 'notFound'}, {outcome: 'notFound'}])
        })

        test('answers notFound for a hidden folder, without its name', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)

            const result = await folderRepository.updateFolder({
                id: deep.id, owner: OWNER, name: {from: 'Stale', to: 'Renamed'}
            })

            assert.deepEqual(result, {outcome: 'notFound'})
        })

        test('refuses a move into a hidden folder', async () => {
            const folder = await storedFolder({id: 'movable', name: 'Movable'})
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)

            const result = await folderRepository.updateFolder({
                id: folder.id, owner: OWNER, parentId: {from: null, to: deep.id}
            })

            assert.deepEqual(result, {outcome: 'parentNotFound'})
        })
    })

    describe('saveFolderDefaults', () => {
        test('answers notFound for a hidden folder', async () => {
            const {gone, deep} = await aBranch(folderRepository)
            await removeFromList(placementRepository, gone)

            const result = await folderRepository.saveFolderDefaults({
                id: deep.id, owner: OWNER, defaultAssetFolder: 'assets', defaultWorkspaceFolder: null
            })

            assert.deepEqual(result, {outcome: 'notFound'})
        })

        test('sets only the defaults, whatever the name and parent are', async () => {
            const parent = await storedFolder({id: 'parent', name: 'Parent'})
            const folder = await storedFolder({name: 'Kenya', parentId: parent.id})

            const result = await folderRepository.saveFolderDefaults({
                id: folder.id, owner: OWNER, defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'workspace'
            })

            assert.deepEqual(result, {outcome: 'saved'})
            assert.deepEqual(await folderNamed(folder.id), {
                ...folder, parentId: parent.id, defaultAssetFolder: 'assets', defaultWorkspaceFolder: 'workspace'
            })
        })

        test('reports notFound for a foreign folder', async () => {
            const foreign = await storedFolder({owner: ANOTHER_OWNER})

            const result = await folderRepository.saveFolderDefaults({
                id: foreign.id, owner: OWNER, defaultAssetFolder: 'assets', defaultWorkspaceFolder: null
            })

            assert.deepEqual(result, {outcome: 'notFound'})
            assert.equal((await folderNamed(foreign.id, ANOTHER_OWNER)).defaultAssetFolder, null)
        })
    })

    describe('writers running at the same time', () => {
        let concurrent
        let concurrentFolderRepository

        before(async () => {
            concurrent = await createTestDb({
                name: 'folderrepositoryconcurrent', migrations: MIGRATIONS_PATH, connections: COMPETING_WRITERS
            })
            concurrentFolderRepository = new FolderRepository(concurrent.db)
        })

        beforeEach(() => concurrent.reset())

        after(() => concurrent?.remove())

        test('lets one of several creates of the same id win, the others answering exists', async () => {
            const folder = aFolder()

            const results = await Promise.allSettled(
                Array.from({length: COMPETING_WRITERS}, () => concurrentFolderRepository.createFolder(folder))
            )

            assert.ok(results.every(({status}) => status === 'fulfilled'))
            assert.deepEqual(
                results.map(({value}) => value.outcome).sort(),
                ['created', 'exists', 'exists', 'exists', 'exists']
            )
            const folders = await concurrentFolderRepository.listFolders(OWNER)
            assert.deepEqual(folders.map(({id}) => id), [folder.id])
        })

        test('lets one of two renames from the same name win when sent at once', async () => {
            const folder = aFolder({name: 'Kenya'})
            await concurrentFolderRepository.createFolder(folder)

            const results = await Promise.all(['Uganda', 'Tanzania'].map(to =>
                concurrentFolderRepository.updateFolder({id: folder.id, owner: OWNER, name: {from: 'Kenya', to}})
            ))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['changed', 'updated'])
            const [stored] = await concurrentFolderRepository.listFolders(OWNER)
            const loser = results.find(({outcome}) => outcome === 'changed')
            assert.equal(loser.current.name, stored.name)
            assert.notEqual(stored.name, 'Kenya')
        })

        test('refuses one of two moves that would put two folders inside each other', async () => {
            const first = aFolder({id: 'first', name: 'First'})
            const second = aFolder({id: 'second', name: 'Second'})
            await concurrentFolderRepository.createFolder(first)
            await concurrentFolderRepository.createFolder(second)

            const results = await Promise.all([[first, second], [second, first]].map(([moved, into]) =>
                concurrentFolderRepository.updateFolder({
                    id: moved.id, owner: OWNER, parentId: {from: null, to: into.id}
                })
            ))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['cycle', 'updated'])
            const folders = await concurrentFolderRepository.listFolders(OWNER)
            assert.deepEqual(folders.map(({id}) => id).sort(), [first.id, second.id])
        })

        // The owner is spelled two ways: both writers must still wait on the same lock.
        test('lets one of two creates of the same name under one parent win, the other answering nameTaken', async () => {
            const folders = [
                aFolder({id: 'first', name: 'Kenya'}),
                aFolder({id: 'second', name: 'kenya', owner: OWNER.toUpperCase()})
            ]

            const results = await Promise.all(folders.map(folder => concurrentFolderRepository.createFolder(folder)))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['created', 'nameTaken'])
            assert.equal((await concurrentFolderRepository.listFolders(OWNER)).length, 1)
        })

        test('lets one of two renames of siblings to the same name win, the other answering nameTaken', async () => {
            const siblings = [aFolder({id: 'first', name: 'First'}), aFolder({id: 'second', name: 'Second'})]
            for (const sibling of siblings) {
                await concurrentFolderRepository.createFolder(sibling)
            }

            const results = await Promise.all(siblings.map(sibling =>
                concurrentFolderRepository.updateFolder({
                    id: sibling.id, owner: OWNER, name: {from: sibling.name, to: 'Kenya'}
                })
            ))

            assert.deepEqual(results.map(({outcome}) => outcome).sort(), ['nameTaken', 'updated'])
            const names = (await concurrentFolderRepository.listFolders(OWNER)).map(({name}) => name)
            assert.equal(names.filter(name => name === 'Kenya').length, 1)
        })
    })

    const storedFolder = async (over = {}) => {
        const folder = aFolder(over)
        await folderRepository.createFolder(folder)
        return {id: folder.id, name: folder.name.trim(), username: folder.owner, parentId: folder.parentId ?? null,
            defaultAssetFolder: null, defaultWorkspaceFolder: null}
    }

    const folderNamed = async (id, owner = OWNER) =>
        (await folderRepository.listFolders(owner)).find(folder => folder.id === id)

    // Enough connections for every writer the concurrency scenarios start at once; queueing stays off, so
    // one more acquisition than this would fail rather than wait.
    const COMPETING_WRITERS = 5

    const MIGRATIONS_PATH = join(dirName(import.meta.url), '../migrations')
})
