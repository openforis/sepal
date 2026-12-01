import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {cp, mkdtemp, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, afterEach, before, describe, test} from 'node:test'

import {createConnection, initDb, migrateDb} from '#sepal/db/postgres'
import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'

describe('recipe database migrations', () => {
    let admin
    const reserved = []

    before(async () => {
        configureNoLogging()
        admin = await createConnection('postgres', {user: 'postgres', password: process.env.POSTGRES_ROOT_PASSWORD})
    })

    afterEach(() => dropReservedDatabases())

    after(() => admin?.end())

    test('creates the recipe, project and folder tables in the selected database', async () => {
        const dbName = await reserveDatabase()

        await initDb(dbName, SCHEMA_PATH)

        const tables = await tableNames(dbName)
        assert.ok(new Set(['folder', 'project', 'recipe']).isSubsetOf(new Set(tables)))
    })

    test('creates empty recipe, project and folder tables', async () => {
        const dbName = await reserveDatabase()

        await initDb(dbName, SCHEMA_PATH)

        assert.deepEqual(await rowCounts(dbName), {recipes: 0, projects: 0, folders: 0})
    })

    test('compares usernames without regard to case', async () => {
        const dbName = await reserveDatabase()
        await initDb(dbName, SCHEMA_PATH)
        const stored = await insertRecipe(dbName, aRecipe())
        const project = await insertProject(dbName, aProject())

        const recipes = await query(dbName, 'SELECT username FROM recipe WHERE username = $1', [stored.username.toUpperCase()])
        const projects = await query(dbName, 'SELECT username FROM project WHERE username = $1', [project.username.toUpperCase()])

        assert.deepEqual(recipes.rows, [{username: stored.username}])
        assert.deepEqual(projects.rows, [{username: project.username}])
    })

    describe('002.do.folders.sql', () => {
        test('makes a root folder of every project, with its name, owner and default folders', async () => {
            const dbName = await aDatabaseAtSchemaVersion(1)
            const kenya = await insertProject(dbName, aProject({id: 'kenya', name: 'Kenya'}))

            await migrateDb(dbName, SCHEMA_PATH)

            const {rows: folders} = await query(dbName, 'SELECT * FROM folder')
            assert.deepEqual(folders, [{...kenya, parent_id: null, removed: false}])
        })

        test('puts each recipe in the folder its project became', async () => {
            const dbName = await aDatabaseAtSchemaVersion(1)
            await insertProject(dbName, aProject({id: 'kenya'}))
            await insertRecipe(dbName, {...aRecipe(), id: 'in-kenya', project_id: 'kenya'})
            await insertRecipe(dbName, {...aRecipe(), id: 'at-root'})

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await folderIds(dbName), [
                {id: 'at-root', folder_id: null},
                {id: 'in-kenya', folder_id: 'kenya'}
            ])
        })

        test('leaves at the root a recipe whose project is empty, unknown, or another owner\'s', async () => {
            const dbName = await aDatabaseAtSchemaVersion(1)
            await insertProject(dbName, aProject({id: 'alices', username: 'alice'}))
            await insertRecipe(dbName, {...aRecipe(), id: 'empty', project_id: ''})
            await insertRecipe(dbName, {...aRecipe(), id: 'foreign', project_id: 'alices'})
            await insertRecipe(dbName, {...aRecipe(), id: 'unknown', project_id: 'removed-long-ago'})

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await folderIds(dbName), [
                {id: 'empty', folder_id: null},
                {id: 'foreign', folder_id: null},
                {id: 'unknown', folder_id: null}
            ])
        })

        // The queries compare placements with IS NOT DISTINCT FROM, which holds only while the root has one spelling.
        test('refuses the empty string as a recipe\'s folder or a folder\'s parent', async () => {
            const dbName = await reserveDatabase()
            await initDb(dbName, SCHEMA_PATH)
            await insertRecipe(dbName, aRecipe())

            await assert.rejects(query(dbName, 'UPDATE recipe SET folder_id = $1', ['']), {code: CHECK_VIOLATION})
            await assert.rejects(
                query(dbName, 'INSERT INTO folder (id, username, name, parent_id) VALUES ($1, $2, $3, $4)',
                    ['a-folder', 'owner', 'A folder', '']),
                {code: CHECK_VIOLATION}
            )
        })
    })

    describe('003.do.folder-removal.sql', () => {
        test('sets a recipe whose folder does not exist or is another owner\'s to the root', async () => {
            const dbName = await aDatabaseAtSchemaVersion(2)
            await insertRecipeInFolder(dbName, {...aRecipe(), id: 'dangling'}, 'gone')
            await insertRecipeInFolder(dbName, {...aRecipe(), id: 'foreign'}, 'alices')
            await insertFolder(dbName, aFolder({id: 'alices', username: 'alice'}))

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await folderIds(dbName), [
                {id: 'dangling', folder_id: null},
                {id: 'foreign', folder_id: null}
            ])
        })

        test('sets a folder whose parent does not exist to the root', async () => {
            const dbName = await aDatabaseAtSchemaVersion(2)
            await insertFolder(dbName, aFolder({id: 'orphan', parent_id: 'gone'}))

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await parentIds(dbName), [{id: 'orphan', parent_id: null}])
        })

        test('keeps every folder and placement that resolves', async () => {
            const dbName = await aDatabaseAtSchemaVersion(2)
            await insertFolder(dbName, aFolder({id: 'outer'}))
            await insertFolder(dbName, aFolder({id: 'inner', parent_id: 'outer'}))
            await insertRecipeInFolder(dbName, {...aRecipe(), id: 'in-inner'}, 'inner')

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await parentIds(dbName), [
                {id: 'inner', parent_id: 'outer'},
                {id: 'outer', parent_id: null}
            ])
            assert.deepEqual(await folderIds(dbName), [{id: 'in-inner', folder_id: 'inner'}])
        })

        test('marks no folder removed', async () => {
            const dbName = await aDatabaseAtSchemaVersion(2)
            await insertFolder(dbName, aFolder({id: 'outer'}))
            await insertFolder(dbName, aFolder({id: 'inner', parent_id: 'outer'}))

            await migrateDb(dbName, SCHEMA_PATH)

            const {rows} = await query(dbName, 'SELECT removed FROM folder')
            assert.deepEqual(rows, [{removed: false}, {removed: false}])
        })

        describe('visible_folder_ids', () => {
            test('gives every folder when none is marked', async () => {
                const dbName = await aDatabaseAtSchemaVersion(3)
                await insertFolder(dbName, aFolder({id: 'B'}))
                await insertFolder(dbName, aFolder({id: 'A', parent_id: 'B'}))
                await insertFolder(dbName, aFolder({id: 'X'}))

                assert.deepEqual(await visibleFolderIds(dbName, 'owner'), ['A', 'B', 'X'])
            })

            test('hides a marked folder and everything below it', async () => {
                const dbName = await aDatabaseAtSchemaVersion(3)
                await insertFolder(dbName, aFolder({id: 'B', removed: true}))
                await insertFolder(dbName, aFolder({id: 'A', parent_id: 'B'}))
                await insertFolder(dbName, aFolder({id: 'D', parent_id: 'A'}))
                await insertFolder(dbName, aFolder({id: 'X'}))

                assert.deepEqual(await visibleFolderIds(dbName, 'owner'), ['X'])
            })

            test('hides what is below a marked folder in the middle', async () => {
                const dbName = await aDatabaseAtSchemaVersion(3)
                await insertFolder(dbName, aFolder({id: 'B'}))
                await insertFolder(dbName, aFolder({id: 'A', parent_id: 'B', removed: true}))
                await insertFolder(dbName, aFolder({id: 'D', parent_id: 'A'}))

                assert.deepEqual(await visibleFolderIds(dbName, 'owner'), ['B'])
            })

            test('hides a cycle and stops', async () => {
                const dbName = await aDatabaseAtSchemaVersion(3)
                await insertFolder(dbName, aFolder({id: 'A', parent_id: 'B'}))
                await insertFolder(dbName, aFolder({id: 'B', parent_id: 'A'}))

                assert.deepEqual(await visibleFolderIds(dbName, 'owner'), [])
            })

            test('gives only the owner\'s folders', async () => {
                const dbName = await aDatabaseAtSchemaVersion(3)
                await insertFolder(dbName, aFolder({id: 'mine'}))
                await insertFolder(dbName, aFolder({id: 'theirs', username: 'alice'}))

                assert.deepEqual(await visibleFolderIds(dbName, 'owner'), ['mine'])
            })
        })
    })

    describe('004.do.unique-folder-names.sql', () => {
        test('numbers each folder that repeats a sibling\'s name, ignoring case and surrounding spaces', async () => {
            const dbName = await aDatabaseAtSchemaVersion(3)
            await insertFolder(dbName, aFolder({id: 'a', name: 'Kenya'}))
            await insertFolder(dbName, aFolder({id: 'b', name: 'kenya '}))
            await insertFolder(dbName, aFolder({id: 'c', name: 'KENYA (2)'}))
            await insertFolder(dbName, aFolder({id: 'd', name: 'Kenya'}))

            await migrateDb(dbName, SCHEMA_PATH)

            assert.deepEqual(await folderNames(dbName), [
                {id: 'a', name: 'Kenya'},
                {id: 'b', name: 'kenya (4)'},
                {id: 'c', name: 'KENYA (2)'},
                {id: 'd', name: 'Kenya (3)'}
            ])
        })

        test('leaves a name that only a removed folder, another parent or another owner repeats', async () => {
            const dbName = await aDatabaseAtSchemaVersion(3)
            await insertFolder(dbName, aFolder({id: 'kept', name: 'Kenya'}))
            await insertFolder(dbName, aFolder({id: 'removed', name: 'Kenya', removed: true}))
            await insertFolder(dbName, aFolder({id: 'nested', name: 'Kenya', parent_id: 'kept'}))
            await insertFolder(dbName, aFolder({id: 'alices', name: 'Kenya', username: 'alice'}))

            await migrateDb(dbName, SCHEMA_PATH)

            const names = await folderNames(dbName)
            assert.ok(names.every(({name}) => name === 'Kenya'), JSON.stringify(names))
        })

        test('shortens a name the column is full of so that its number fits', async () => {
            const dbName = await aDatabaseAtSchemaVersion(3)
            const full = '🌍'.repeat(255)
            await insertFolder(dbName, aFolder({id: 'a', name: full}))
            await insertFolder(dbName, aFolder({id: 'b', name: full}))

            await migrateDb(dbName, SCHEMA_PATH)

            assert.equal((await folderNames(dbName))[1].name, `${'🌍'.repeat(251)} (2)`)
        })

        test('refuses a folder that repeats an unremoved sibling\'s name, at the root too', async () => {
            const dbName = await aDatabaseAtSchemaVersion(4)
            await insertFolder(dbName, aFolder({id: 'kenya', name: 'Kenya'}))
            await insertFolder(dbName, aFolder({id: 'nested', name: 'Nairobi', parent_id: 'kenya'}))

            await assert.rejects(insertFolder(dbName, aFolder({id: 'root-twin', name: ' KENYA'})), {code: UNIQUE_VIOLATION})
            await assert.rejects(
                insertFolder(dbName, aFolder({id: 'nested-twin', name: 'nairobi', parent_id: 'kenya'})),
                {code: UNIQUE_VIOLATION}
            )
            await insertFolder(dbName, aFolder({id: 'removed-twin', name: 'Kenya', removed: true}))
        })
    })

    // Deliberately not IF NOT EXISTS: a name collision must fail rather than take over a database
    // someone else owns, so only databases this suite created are ever dropped.
    const reserveDatabase = async () => {
        const dbName = `recipe_migrations_test_${randomBytes(6).toString('hex')}`
        await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(dbName)} OWNER ${admin.escapeIdentifier(process.env.POSTGRES_USER)}`)
        reserved.push(dbName)
        return dbName
    }

    // Copies the real migrations unchanged, so the full stream validates them before applying the rest.
    const aDatabaseAtSchemaVersion = async version => {
        const dbName = await reserveDatabase()
        const earlierVersions = await mkdtemp(join(tmpdir(), 'recipe-schema-'))
        try {
            const files = (await readdir(SCHEMA_PATH))
                .filter(name => /^\d{3}\.do\..*\.sql$/.test(name) && Number(name.slice(0, 3)) <= version)
            for (const file of files) {
                await cp(join(SCHEMA_PATH, file), join(earlierVersions, file))
            }
            await initDb(dbName, earlierVersions)
        } finally {
            await rm(earlierVersions, {recursive: true, force: true})
        }
        return dbName
    }

    const dropReservedDatabases = async () => {
        for (const dbName of reserved.splice(0)) {
            await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(dbName)} WITH (FORCE)`)
        }
    }

    const query = async (dbName, sql, params) => {
        const connection = await createConnection(dbName, {user: 'postgres', password: process.env.POSTGRES_ROOT_PASSWORD})
        try {
            return await connection.query(sql, params)
        } finally {
            await connection.end()
        }
    }

    const insertRecipe = async (dbName, recipe) => {
        await query(
            dbName,
            `INSERT INTO recipe (id, username, name, type, contents, creation_time, update_time, project_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [recipe.id, recipe.username, recipe.name, recipe.type, recipe.contents, recipe.creation_time,
                recipe.update_time, recipe.project_id ?? null]
        )
        return recipe
    }

    const insertProject = async (dbName, project) => {
        await query(
            dbName,
            `INSERT INTO project (id, username, name, default_asset_folder, default_workspace_folder)
             VALUES ($1, $2, $3, $4, $5)`,
            [project.id, project.username, project.name, project.default_asset_folder, project.default_workspace_folder]
        )
        return project
    }

    const insertFolder = async (dbName, folder) => {
        await query(
            dbName,
            `INSERT INTO folder (id, username, name, parent_id${folder.removed === undefined ? '' : ', removed'})
             VALUES ($1, $2, $3, $4${folder.removed === undefined ? '' : ', $5'})`,
            [folder.id, folder.username, folder.name, folder.parent_id ?? null,
                ...(folder.removed === undefined ? [] : [folder.removed])]
        )
    }

    const insertRecipeInFolder = async (dbName, recipe, folderId) => {
        await insertRecipe(dbName, recipe)
        await query(dbName, 'UPDATE recipe SET folder_id = $1 WHERE id = $2', [folderId, recipe.id])
    }

    const parentIds = async dbName => {
        const {rows} = await query(dbName, 'SELECT id, parent_id FROM folder ORDER BY id')
        return rows
    }

    const folderNames = async dbName => {
        const {rows} = await query(dbName, 'SELECT id, name FROM folder ORDER BY id')
        return rows
    }

    const visibleFolderIds = async (dbName, owner) => {
        const {rows} = await query(dbName, 'SELECT id FROM visible_folder_ids($1)', [owner])
        return rows.map(({id}) => id).sort()
    }

    const folderIds = async dbName => {
        const {rows} = await query(dbName, 'SELECT id, folder_id FROM recipe ORDER BY id')
        return rows
    }

    const rowCounts = async dbName => {
        const {rows: [counts]} = await query(
            dbName,
            `SELECT (SELECT COUNT(*) FROM recipe) AS recipes, (SELECT COUNT(*) FROM project) AS projects,
                (SELECT COUNT(*) FROM folder) AS folders`
        )
        return counts
    }

    const tableNames = async dbName => {
        const {rows} = await query(
            dbName,
            'SELECT table_name FROM information_schema.tables WHERE table_schema = \'public\' ORDER BY table_name'
        )
        return rows.map(({table_name}) => table_name)
    }
})

const aRecipe = () => ({
    id: 'a-recipe',
    username: 'owner',
    name: 'A recipe',
    type: 'MOSAIC',
    contents: {},
    creation_time: new Date('2026-01-01T00:00:00Z'),
    update_time: new Date('2026-01-01T00:00:00Z')
})

const aProject = (over = {}) => ({
    id: 'a-project',
    username: 'owner',
    name: 'A project',
    default_asset_folder: 'assets/kenya',
    default_workspace_folder: 'downloads/kenya',
    ...over
})

const aFolder = (over = {}) => ({
    id: 'a-folder',
    username: 'owner',
    name: 'A folder',
    ...over
})

const CHECK_VIOLATION = '23514'
const UNIQUE_VIOLATION = '23505'

const SCHEMA_PATH = join(dirName(import.meta.url), '../migrations')
