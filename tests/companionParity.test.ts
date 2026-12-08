import { isBuiltin } from 'node:module'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

import { shapeDefinitions } from '../backend/auth/shapeDefinitions.mjs'
import {
  fieldDefinitionsSql,
  syncFieldViews,
} from '../companion/src/agent/fieldViews.ts'
import { applyGisSchema, editableTables } from '../companion/src/agent/gis.ts'
import { addressesOf } from '../companion/src/main/installation.ts'
import { GIS_KEYS, GIS_SHAPES } from '../companion/src/renderer/format.ts'
import { createTestDb } from './helpers/createTestDb.ts'

/**
 * The desktop companion (companion/) runs the sync the browser runs, with
 * the files `npm run sync-sql` mirrors into it. These tests fail by name
 * when the two drift: local-postgis-sync-proposal.md, §13 "Staying current".
 * They need no install of the companion — companion/test/ has its own.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const read = (...parts: string[]) =>
  readFileSync(join(repoRoot, ...parts), 'utf8')
const list = (...parts: string[]) => readdirSync(join(repoRoot, ...parts))
const exists = (...parts: string[]) => existsSync(join(repoRoot, ...parts))

const sharedDir = ['companion', 'src', 'shared']

/** every file under a directory of the repository, recursively */
const walk = (dir: string[]): string[] =>
  list(...dir).flatMap((name) =>
    statSync(join(repoRoot, ...dir, name)).isDirectory() ?
      walk([...dir, name])
    : [join(...dir, name)],
  )

/** what a source imports, and whether for types only — erased at run time */
const importsOf = (source: string) =>
  [...source.matchAll(/^import\s+(type\s+)?([^;]*?)\s+from\s+'([^']+)'/gm)].map(
    ([, typeOnly, clause, target]) => {
      const specifiers = clause!
        .replace(/[{}]/g, '')
        .split(',')
        .map((specifier) => specifier.trim())
        .filter((specifier) => specifier !== '')
      return {
        target: target!,
        typesOnly:
          typeOnly !== undefined ||
          specifiers.every((specifier) => specifier.startsWith('type ')),
      }
    },
  )

describe('the companion pins what the browser runs', () => {
  const rootPackage = JSON.parse(read('package.json'))
  const companionPackage = JSON.parse(read('companion', 'package.json'))

  it('the same PGlite and Electric packages as the root, every version exact', () => {
    for (const name of [
      '@electric-sql/pglite',
      '@electric-sql/pglite-postgis',
      '@electric-sql/pglite-sync',
      '@electric-sql/client',
      '@electric-sql/experimental',
    ]) {
      expect(companionPackage.dependencies[name], name).toBe(
        rootPackage.dependencies[name],
      )
    }
    for (const [name, version] of Object.entries({
      ...companionPackage.dependencies,
      ...companionPackage.devDependencies,
    })) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/)
    }
    // the root's override: the sync on the client version without the crash loops
    expect(companionPackage.overrides['@electric-sql/pglite-sync']).toEqual(
      rootPackage.overrides['@electric-sql/pglite-sync'],
    )
  })

  it('patches its own node_modules with the repository’s patch of the sync', () => {
    expect(companionPackage.scripts.postinstall).toBe(
      'node ../scripts/patch-pglite-sync.mjs node_modules',
    )
    // the patch takes the directory to patch; without one it is the root's
    expect(read('scripts', 'patch-pglite-sync.mjs')).toContain(
      "process.argv[2] ? resolve(process.argv[2]) : join(root, 'node_modules')",
    )
  })

  it('gives the installed sync library the hooks src/modules/syncMoveOuts.ts hands it', () => {
    const dist = ['node_modules', '@electric-sql', 'pglite-sync', 'dist']
    for (const file of ['index.js', 'index.cjs']) {
      const root = read(...dist, file)
      // the companion's install is patched by the same script — where it is
      // installed: the continuous integration's verify job has only the root's
      if (exists('companion', ...dist, file)) {
        expect(read('companion', ...dist, file), `companion/${file}`).toBe(root)
      }
      for (const patch of [
        // the patch points of scripts/patch-pglite-sync.mjs
        '/* ps:ordered-apply */',
        '/* ps:resume-watermark */',
        '/* ps:json-column-list */',
        // a batch when it arrives, and the messages a commit applied, in its transaction
        '/* ps:move-out-hooks */onMessages:psOnMessages,onApplied:psOnApplied',
        'await psOnMessages?.(',
        'await psOnApplied?.(O,N)',
      ]) {
        expect(root, `${file}: ${patch}`).toContain(patch)
      }
    }
    // What the module reads as the library does — a change it drops, one it
    // holds back, what it throws away for a shape it reads anew — is these
    // lines. pglite-sync changed them: review syncMoveOuts.ts.
    const library = read(...dist, 'index.js')
    expect(library).toContain(
      'if(!(c.headers.is_move_in===!0)&&R<=p)return;let B=c.headers.last??!1;E.has(R)||E.set(R,[]),E.get(R).push(c),B&&P.set(c.shape,R)',
    )
    expect(library).toContain(
      'if(E<=p)return;P.set(c.shape,E);break}case"must-refetch":{',
    )
    expect(library).toContain(
      'j.get(c.shape).clear(),P.set(c.shape,BigInt(-1)),U.add(c.shape)',
    )
  })

  it('mirrors exactly the SQL the browser database runs', () => {
    const browser = list('src', 'sql').sort()
    const companion = list(...sharedDir, 'sql').sort()
    // no file left behind from a mapping that was removed
    expect(companion).toEqual(browser)
    for (const file of browser) {
      expect(read(...sharedDir, 'sql', file), file).toBe(
        read('src', 'sql', file),
      )
    }
  })

  it('mirrors the files the sync script names, and nothing else', () => {
    const script = read('scripts', 'sync-sql.mjs')
    const block = script.slice(script.indexOf('const companionModuleMappings'))
    const modules = [
      ...block
        .slice(0, block.indexOf('\n]'))
        .matchAll(/\['(\w+\.(?:ts|mjs))', '\w+\.(?:ts|mjs)'\]/g),
    ].map((match) => match[1]!)
    expect(modules.length).toBeGreaterThan(0)
    expect(list(...sharedDir).sort()).toEqual(
      ['sql', 'shapeDefinitions.mjs', ...modules].sort(),
    )
    for (const file of modules) {
      expect(read(...sharedDir, file), file).toBe(read('src', 'modules', file))
    }
    expect(read(...sharedDir, 'shapeDefinitions.mjs')).toBe(
      read('backend', 'auth', 'shapeDefinitions.mjs'),
    )
  })

  it('sets its database up with the browser’s first run, in its order', () => {
    // SqlInitializer's first-run branch, statement by statement
    const component = read('src', 'components', 'SqlInitializer.tsx')
    const branch = component.slice(
      component.indexOf('// need to create functions, tables and triggers'),
      component.indexOf(
        'await stamp()',
        component.indexOf('// need to create functions, tables and triggers'),
      ),
    )
    expect(branch).not.toBe('')
    const fileOf = (label: string): string => {
      if (label === 'postgis extension') return label
      const file = label.match(/^(\w+\.sql)/)?.[1]
      if (file) return file
      // a variable name: immutableDateSql → immutableDate.sql
      const variable = label.match(/^(\w+)Sql\b/)?.[1]
      if (variable)
        return `${variable[0]!.toLowerCase()}${variable.slice(1)}.sql`
      throw new Error(
        `SqlInitializer runs "${label}" on a first run: add it to firstRunSql in companion/src/agent/database.ts and to this test`,
      )
    }
    const browser: string[] = []
    for (const match of branch.matchAll(/exec\(/g)) {
      let depth = 1
      let index = match.index! + match[0].length
      let quote: string | null = null
      const start = index
      for (; index < branch.length && depth > 0; index++) {
        const char = branch[index]
        if (quote) {
          if (char === '\\') index++
          else if (char === quote) quote = null
        } else if (char === "'" || char === '`' || char === '"') quote = char
        else if (char === '(') depth++
        else if (char === ')') depth--
      }
      const literals = [...branch.slice(start, index).matchAll(/'([^']*)'/g)]
      browser.push(fileOf(literals.at(-1)?.[1] ?? ''))
    }
    expect(browser.length).toBeGreaterThan(15)

    const database = read('companion', 'src', 'agent', 'database.ts')
    const list_literal = database.match(
      /export const firstRunSql[^=]*=\s*\[([\s\S]*?)\]/,
    )?.[1]
    expect(
      list_literal,
      'firstRunSql in companion/src/agent/database.ts',
    ).toBeDefined()
    const companion = [...list_literal!.matchAll(/'([^']+)'/g)].map(
      (match) => match[1]!,
    )
    expect(companion).toEqual(browser)
    for (const entry of browser) {
      if (entry === 'postgis extension') continue
      expect(exists('src', 'sql', entry), entry).toBe(true)
      expect(exists(...sharedDir, 'sql', entry), entry).toBe(true)
    }
  })
})

describe('the shared files', () => {
  const files = list(...sharedDir).filter((file) => /\.(ts|mjs)$/.test(file))

  it('import nothing but shared files and types', () => {
    expect(files.length).toBeGreaterThan(3)
    for (const file of files) {
      const source = read(...sharedDir, file)
      for (const statement of source.matchAll(
        /^import\s+(type\s+)?([^;]*?)\s+from\s+'([^']+)'/gm,
      )) {
        const [, typeOnly, clause, target] = statement
        const what = `${file} imports ${target}`
        if (target!.startsWith('.')) {
          expect(target, what).toMatch(/^\.\/\w/)
          expect(exists(...sharedDir, target!.slice(2)), what).toBe(true)
          continue
        }
        // a package: types only, erased at run time
        const specifiers = clause!
          .replace(/[{}]/g, '')
          .split(',')
          .map((s) => s.trim())
        expect(
          typeOnly !== undefined ||
            specifiers.every((specifier) => specifier.startsWith('type ')),
          what,
        ).toBe(true)
      }
    }
  })
})

describe('the agent', () => {
  it('reaches the app through the shared files only', () => {
    const sources = walk(['companion', 'src', 'agent']).filter((file) =>
      /\.ts$/.test(file),
    )
    expect(sources.length).toBeGreaterThan(5)
    for (const file of sources) {
      for (const statement of read(file).matchAll(/from\s+'(\.[^']+)'/g)) {
        const target = statement[1]!
        expect(
          target.startsWith('../shared/') || target.startsWith('./'),
          `${file} imports ${target}`,
        ).toBe(true)
        expect(
          exists('companion', 'src', 'agent', target),
          `${file}: ${target} is not mirrored (npm run sync-sql)`,
        ).toBe(true)
      }
    }
  })
})

describe('the Electron main process', () => {
  const sources = walk(['companion', 'src', 'main']).filter((file) =>
    /\.ts$/.test(file),
  )

  it('holds no database, and takes from the agent its protocol and the certificate only', () => {
    // the same boundary as the ESLint rule for companion/src/main, on the
    // text — ESLint's resolver does not reach across the companion's package
    expect(sources.length).toBeGreaterThan(8)
    for (const file of sources) {
      for (const { target } of importsOf(read(file))) {
        const what = `${file} imports ${target}`
        if (!target.startsWith('.')) {
          // Electron, and the Node it brings
          expect(
            target === 'electron' ||
              target.startsWith('electron/') ||
              target.startsWith('node:') ||
              isBuiltin(target),
            what,
          ).toBe(true)
          continue
        }
        expect(
          target.startsWith('./') ||
            target === '../agent/protocol.ts' ||
            target === '../agent/caddy.ts',
          what,
        ).toBe(true)
        expect(exists('companion', 'src', 'main', target), what).toBe(true)
      }
    }
  })

  it('is the only one that speaks to the agent: the window is given a bridge, and nothing else', () => {
    const bridge = read('companion', 'src', 'main', 'bridge.ts')
    const channels = [...bridge.matchAll(/(\w+): '(companion:[\w-]+)'/g)]
    expect(channels.map(([, name]) => name)).toEqual([
      'view',
      'pause',
      'resume',
      'stop',
      'restart',
      'logs',
      'openDataDirectory',
      // the desktop sign-in (phase B, part 2): made in the browser, kept by the main process
      'signIn',
      'signOut',
      // the local data (phase B, part 3): what it holds, the edits, its removal
      'overview',
      // the report for support (phase C)
      'diagnostics',
      // the waiting edits, kept in a file and brought back (phase C): the window names no path
      'keepEdits',
      'bringEdits',
      // the working set: which of a project's subprojects the GIS offers — the
      // window names the project and the subprojects by their ids
      'subprojects',
      'chooseSubprojects',
      // whether the companion starts with the computer (phase C)
      'startWithComputer',
      'discardEdit',
      'removeData',
      'quit',
    ])
    const names = channels.map(([, name]) => name)
    // the window's bridge and the main process's answers each cover the
    // allowlist whole, and ask for nothing beside it
    for (const [file, what] of [
      ['preload.ts', 'the window can ask'],
      ['ipc.ts', 'the main process answers'],
    ] as const) {
      const asked = [
        ...read('companion', 'src', 'main', file).matchAll(/CHANNELS\.(\w+)/g),
      ].map(([, name]) => name)
      expect([...new Set(asked)].sort(), what).toEqual([...names].sort())
    }
  })
})

describe('an installed companion', () => {
  it('speaks to the app at the web application’s own addresses', () => {
    // The companion may not import the web application's modules (§13), so
    // its addresses are held to their text. A checkout speaks to the
    // development stack instead (companion/test/main/installation.test.ts).
    const own = addressesOf(true, {})
    const constants = read('src', 'modules', 'constants.ts')
    expect(constants).toContain(`'${own.postgrest}'`)
    expect(constants).toContain(`'${own.shape}'`)
    expect(read('src', 'modules', 'authClient.ts')).toContain(`'${own.auth}'`)
    // the app's own origin: where src/main.tsx sends a visit of a retired host
    expect(read('src', 'main.tsx')).toContain(`${own.appOrigin}\${`)
  })

  it('is one of the releases only from an installer: a checkout does not look for a newer one', () => {
    const index = read('companion', 'src', 'main', 'index.ts')
    expect(index).toContain('const installed = app.isPackaged')
    // the ask is given where the companion is installed, and nowhere else
    expect(index).toMatch(/\.\.\.\(installed \?\s*\{\s*askForUpdate:/)
  })
})

describe('the window', () => {
  const sources = walk(['companion', 'src', 'renderer']).filter((file) =>
    /\.tsx?$/.test(file),
  )

  it('has no Node and no Electron, and takes of the main process the state’s words and the bridge', () => {
    // the same boundary as the ESLint rule for companion/src/renderer, on
    // the text
    expect(sources.length).toBeGreaterThan(5)
    for (const file of sources) {
      for (const { target, typesOnly } of importsOf(read(file))) {
        const what = `${file} imports ${target}`
        if (!target.startsWith('.')) {
          expect(['react', 'react-dom', 'react-dom/client'], what).toContain(
            target,
          )
          continue
        }
        if (target.startsWith('./')) continue
        expect(
          target === '../main/state.ts' ||
            target === '../main/bridge.ts' ||
            (typesOnly &&
              (target.startsWith('../main/') ||
                target === '../agent/protocol.ts')),
          what,
        ).toBe(true)
        expect(exists('companion', 'src', 'renderer', target), what).toBe(true)
      }
    }
  })

  it('is a page that fetches nothing: its policy has no gap, as built', () => {
    const page = read('companion', 'src', 'renderer', 'index.html')
    expect(page).toContain(
      "default-src 'none'; script-src 'self'; style-src 'self'__STYLE__;",
    )
    expect(page).toContain('connect-src __CONNECT__;')
    // the gaps are the build's to fill: with nothing
    expect(read('companion', 'electron.vite.config.ts')).toContain(
      "fill(html, '', \"'none'\")",
    )
    // nothing of the window runs with a privilege the policy grants
    for (const source of sources) {
      expect(read(source), source).not.toMatch(/unsafe-eval/)
      expect(read(source), source).not.toMatch(/@vitejs\/plugin-react/)
    }
  })

  it('runs sandboxed, with context isolation and without Node', () => {
    const window = read('companion', 'src', 'main', 'window.ts')
    for (const setting of [
      'sandbox: true',
      'contextIsolation: true',
      'nodeIntegration: false',
      'webviewTag: false',
    ]) {
      expect(window, setting).toContain(setting)
    }
    expect(window).toContain('will-navigate')
    // Nothing opens a new window: the answer is deny, whatever came. The two
    // ways out are the tester's guide and the repository's releases, handed
    // to the desktop's browser — and only an address outside.ts knows for
    // either
    expect(window).toMatch(
      /setWindowOpenHandler\(\(\{ url \}\) => \{\s*if \(outsideAddress\(url\) !== null\) \{\s*shell\.openExternal\(url\)\.catch\(\(\) => undefined\)\s*\}\s*return \{ action: 'deny' \}\s*\}\)/,
    )
    expect([...window.matchAll(/shell\.openExternal\(/g)]).toHaveLength(1)
    const outside = read('companion', 'src', 'main', 'outside.ts')
    expect(outside).toContain("protocol === 'https:'")
    expect(outside).toContain('asked.origin === origin')
    // two addresses, under one rule: https, GitHub, and the one path
    expect(outside).toMatch(/const guideAddress = under\(GUIDE_AT\)/)
    expect(outside).toMatch(/const releaseAddress = under\(RELEASES_AT\)/)
    expect(outside).toMatch(/guideAddress\(url\) \?\? releaseAddress\(url\)/)
    expect(
      [...outside.matchAll(/= under\((\w+)\)/g)].map(([, at]) => at),
    ).toEqual(['GUIDE_AT', 'RELEASES_AT'])
  })
})

describe('the gis views against the app', () => {
  let ctx: Awaited<ReturnType<typeof createTestDb>> | null = null

  /** the browser's schema, with the companion's gis schema and typed views on top */
  const companionDb = async () => {
    ctx = await createTestDb()
    await applyGisSchema(ctx.db)
    await seed(ctx)
    await ctx.db.transaction((tx) => syncFieldViews(tx))
    return ctx.db
  }

  /**
   * The fixture's project with one place level, and its place, action and a
   * check with geometries — as the sync delivers them
   */
  const seed = async (fixture: Awaited<ReturnType<typeof createTestDb>>) => {
    const { project, place, action } = fixture.ids
    const point = `ST_ForceCollection(ST_SetSRID(ST_GeomFromText('MULTIPOINT((8.5 47.5))'), 4326))`
    await fixture.db.exec(`
      BEGIN;
      SET LOCAL electric.syncing = true;
      INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
        ('${project}', 1, 'Population', 'Populations');
      UPDATE projects SET geometry =
        ST_GeomFromText('SRID=4326;MULTIPOLYGON(((7.9 46.9,8.2 46.9,8.2 47.2,7.9 47.2,7.9 46.9)))')
        WHERE project_id = '${project}';
      UPDATE places SET geometry = ${point} WHERE place_id = '${place}';
      UPDATE actions SET geometry = ${point} WHERE action_id = '${action}';
      INSERT INTO checks (check_id, place_id, date, geometry) VALUES
        ('40000000-0000-7000-8000-000000000002', '${place}', '2026-05-02', ${point});
      COMMIT;
    `)
  }

  /** the layers of the seed, as the database names them: the project's, its subproject's, then the level's */
  const seededLayers = [
    'test_project_test_subproject_population_actions_points',
    'test_project_test_subproject_population_checks_points',
    'test_project_test_subproject_populations_points',
  ]

  /**
   * What the names of the layers are made from: the projects' names, the
   * subprojects' and the levels' — ps_gis.layer and ps_gis.level_name read
   * them, and fieldViews.ts joins the tables to name every layer at once; a
   * function's or a query's reads are not written down as a view's are.
   */
  const namedFrom = (): Read[] => {
    const schema = read('companion', 'src', 'agent', 'sql', 'gis-schema.sql')
    const levelName = schema.slice(
      schema.indexOf('FUNCTION ps_gis.level_name'),
      schema.indexOf('FUNCTION ps_gis.cut'),
    )
    expect(levelName).toContain('FROM public.place_levels pl')
    expect(levelName).toContain('ORDER BY pl.place_level_id')
    expect(schema).toContain('FROM public.projects pr')
    expect(schema).toContain('FROM public.subprojects s')
    const generator = read('companion', 'src', 'agent', 'fieldViews.ts')
    for (const of of ['c.project_id', 'r.project_id']) {
      expect(generator).toContain(
        `LEFT JOIN public.projects pr ON pr.project_id = ${of}`,
      )
    }
    for (const of of ['c.subproject_id', 'r.subproject_id']) {
      expect(generator).toContain(
        `LEFT JOIN public.subprojects s ON s.subproject_id = ${of}`,
      )
    }
    expect(generator).toContain('FROM public.place_levels')
    return [
      ...[
        ...new Set(
          [...levelName.matchAll(/pl\.(\w+)/g)].map(([, column]) => column!),
        ),
      ].map((column) => ({ table: 'place_levels', column })),
      { table: 'projects', column: 'name' },
      { table: 'projects', column: 'project_id' },
      { table: 'subprojects', column: 'name' },
      { table: 'subprojects', column: 'subproject_id' },
    ]
  }

  afterEach(async () => {
    await ctx?.db.close()
    ctx = null
  })

  type Db = Awaited<ReturnType<typeof createTestDb>>['db']

  /** a column of a synced table, as the companion reads it; `*` is the whole table */
  type Read = { table: string; column: string }

  /**
   * What the views of the companion's two schemas read from `public` — through
   * views that read views — as the database records it in pg_depend. Not from
   * the SQL text: it keeps a definition in its own words, without schema names
   * and without aliases. A query is looked at the same way once it is made a
   * view, in a transaction that is rolled back.
   */
  const readsOf = async (db: Db, asView?: string): Promise<Read[]> => {
    type Dependency = {
      view: string
      schema: string
      relation: string
      column: string | null
    }

    /** what each view reads directly: the relation, and the column — or the whole relation */
    const dependencies = async (sql: Pick<Db, 'query'>) =>
      (
        await sql.query<Dependency>(`
          SELECT DISTINCT vc.relname AS view, n.nspname AS schema,
            c.relname AS relation,
            CASE WHEN d.refobjsubid > 0 THEN a.attname END AS column
          FROM pg_depend d
          JOIN pg_rewrite r ON r.oid = d.objid
          JOIN pg_class vc ON vc.oid = r.ev_class
          JOIN pg_namespace vn ON vn.oid = vc.relnamespace
          JOIN pg_class c ON c.oid = d.refobjid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          LEFT JOIN pg_attribute a
            ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
          WHERE d.classid = 'pg_rewrite'::regclass
            AND d.refclassid = 'pg_class'::regclass
            AND vn.nspname IN ('gis', 'ps_gis') AND c.oid <> vc.oid
        `)
      ).rows

    let rows: Dependency[] = []
    if (asView) {
      const rollback = new Error('rollback')
      await db
        .transaction(async (tx) => {
          await tx.exec(`CREATE VIEW ps_gis.under_test AS ${asView}`)
          rows = await dependencies(tx)
          // rolled back: the view only makes the database look at the query
          throw rollback
        })
        .catch((error: unknown) => {
          if (error !== rollback) throw error
        })
    } else {
      rows = await dependencies(db)
    }

    const direct = new Map<string, Dependency[]>()
    for (const row of rows)
      direct.set(row.view, [...(direct.get(row.view) ?? []), row])
    const reads = (view: string): Read[] =>
      (direct.get(view) ?? []).flatMap((read) =>
        read.schema === 'public' ?
          [{ table: read.relation, column: read.column ?? '*' }]
        : ['gis', 'ps_gis'].includes(read.schema) ? reads(read.relation)
        : [],
      )
    // the views there are — or, for a query, only the view made of it
    return (asView ? ['under_test'] : [...direct.keys()]).flatMap(reads)
  }

  it('read synced tables only, and no account, session or user table', async () => {
    const db = await companionDb()
    const tables = new Set(
      [
        ...(await readsOf(db)),
        // the layers' names: made by functions (namedFrom)
        ...namedFrom(),
      ].map(({ table }) => table),
    )
    expect([...tables].sort()).toEqual([
      'actions',
      'checks',
      'place_levels',
      'places',
      'projects',
      'subprojects',
    ])

    // what makes the typed views reads the fields' definitions — nothing more
    const madeFrom = new Set(
      (await readsOf(db, fieldDefinitionsSql)).map(({ table }) => table),
    )
    expect([...madeFrom].sort()).toEqual([
      'field_types',
      'fields',
      'lists',
      'widget_types',
    ])
    // what is read is delivered: otherwise it stays empty locally
    for (const table of [...tables, ...madeFrom]) {
      expect(shapeDefinitions[table], table).toBeDefined()
    }
  })

  it('read no column a shape with a column list withholds', async () => {
    const db = await companionDb()
    // columns the local database makes itself: not delivered, and still there
    const { rows: generated } = await db.query<{
      table_name: string
      column_name: string
    }>(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND is_generated = 'ALWAYS'
    `)
    const madeLocally = new Set(
      generated.map((row) => `${row.table_name}.${row.column_name}`),
    )

    const reads = [
      ...(await readsOf(db)),
      ...(await readsOf(db, fieldDefinitionsSql)),
      ...namedFrom(),
    ]
    const withheld = reads.filter(({ table, column }) => {
      const delivered = shapeDefinitions[table]?.columns
      // a shape without a column list delivers every column
      return (
        delivered &&
        !delivered.includes(column) &&
        !madeLocally.has(`${table}.${column}`)
      )
    })
    expect(withheld).toEqual([])
  })

  it('are editable for exactly the tables the geometry import accepts', async () => {
    const db = await companionDb()
    // anew on every start, and on every round: nothing changes
    expect(await db.transaction((tx) => syncFieldViews(tx))).toEqual({
      created: [],
      extended: [],
      recreated: [],
      dropped: [],
    })

    // what the server accepts: the case list of import_own_geometries
    const accepted = new Map(
      [
        ...read('backend', 'db', 'init', '23_importOwnGeometries.sql').matchAll(
          /WHEN '(\w+)' THEN pk := '(\w+)'/g,
        ),
      ].map((match) => [match[1]!, match[2]!]),
    )
    expect([...accepted.keys()].sort()).toEqual([
      'actions',
      'checks',
      'places',
      'projects',
    ])

    const { rows } = await db.query<{ view: string; definition: string }>(`
      SELECT c.relname AS view, pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'gis' AND NOT t.tgisinternal
      ORDER BY c.relname, t.tgname
    `)
    expect(rows.length).toBeGreaterThan(0)

    const eventsPerView = new Map<string, Set<string>>()
    const editable = new Set<string>()
    for (const { view, definition } of rows) {
      const match = definition.match(
        /INSTEAD OF (UPDATE|INSERT|DELETE) ON gis\.(\w+) FOR EACH ROW EXECUTE FUNCTION ps_gis\.geometry_edit\('(\w+)', '(\w+)'\)/,
      )
      expect(match, `gis.${view}: ${definition}`).not.toBeNull()
      const [, event, , table, key] = match!
      // one view edits one table, under that table's key as the import knows it
      expect(accepted.get(table!), `gis.${view}`).toBe(key)
      if (!eventsPerView.has(view)) eventsPerView.set(view, new Set())
      eventsPerView.get(view)!.add(event!)
      editable.add(table!)
    }
    // the guard is complete: no view lets an insert or a delete through
    for (const [view, events] of eventsPerView) {
      expect([...events].sort(), `gis.${view}`).toEqual([
        'DELETE',
        'INSERT',
        'UPDATE',
      ])
    }
    // the layers of the seed — a place, an action and a check of one
    // project's level, each with its points — and the project area
    expect([...eventsPerView.keys()].sort()).toEqual([
      'projects',
      ...seededLayers,
    ])
    expect([...editable].sort()).toEqual([...accepted.keys()].sort())

    // the agent sends for the same tables, with the same keys
    expect(
      [...editableTables].map(({ table, key }) => [table, key]).sort(),
    ).toEqual([...accepted].sort())
  })

  it('are the layers the window names, keyed as it says', async () => {
    const db = await companionDb()
    const { rows } = await db.query<{ view: string; definition: string }>(`
      SELECT c.relname AS view, pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'gis' AND NOT t.tgisinternal
    `)
    // each view's UPDATE trigger says which table it edits, under which key
    const keyed = new Map<string, string>()
    const tableOf = new Map<string, string>()
    for (const { view, definition } of rows) {
      const match = definition.match(
        /INSTEAD OF UPDATE ON gis\.(\w+) FOR EACH ROW EXECUTE FUNCTION ps_gis\.geometry_edit\('(\w+)', '(\w+)'\)/,
      )
      if (match) {
        keyed.set(view, match[3]!)
        tableOf.set(view, match[2]!)
      }
    }
    expect([...keyed.keys()].sort()).toEqual(['projects', ...seededLayers])

    // every layer of the schema, and no other, follows the rule the window
    // states (texts.layersHow): a plain name — a project's, a subproject's,
    // then its level's — that ends in one of the shapes the window knows; two
    // that read alike differ by a number, 2 or more. And the key is the one
    // the window names for the table, which the view edits
    const shape = `(${GIS_SHAPES.join('|')})`
    for (const [view, key] of keyed) {
      if (view !== 'projects') {
        expect(view, `gis.${view}`).toMatch(
          new RegExp(`^[a-z0-9_]+_${shape}(_(?:[2-9]|[1-9][0-9]+))?$`),
        )
        expect(view.length, `gis.${view}`).toBeLessThanOrEqual(63)
      }
      expect(key, `gis.${view}`).toBe(
        GIS_KEYS[tableOf.get(view) as keyof typeof GIS_KEYS],
      )
    }
    // and the window's keys are the server's, table for table
    const accepted = new Map(
      [
        ...read('backend', 'db', 'init', '23_importOwnGeometries.sql').matchAll(
          /WHEN '(\w+)' THEN pk := '(\w+)'/g,
        ),
      ].map((match) => [match[1]!, match[2]!] as const),
    )
    expect(
      [...accepted]
        .map(
          ([table, key]) =>
            [table, GIS_KEYS[table as keyof typeof GIS_KEYS] ?? key] as const,
        )
        .sort(),
    ).toEqual([...accepted].sort())

    // and each is written down in the registry, by what it holds
    const { rows: registered } = await db.query<{ view: string }>(
      `SELECT view_name AS view FROM ps_gis.gis_layers`,
    )
    expect(registered.map(({ view }) => view).sort()).toEqual(seededLayers)

    // the key is the view's first column: that is the one QGIS takes by
    // itself. (gis.field_columns is a view too — the companion's own, no layer)
    const first = await db.query<{ view: string; column: string }>(`
      SELECT c.relname AS view, a.attname AS column
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = 1
      WHERE n.nspname = 'gis' AND c.relkind = 'v'
    `)
    for (const { view, column } of first.rows) {
      if (!keyed.has(view)) continue
      expect(column, `gis.${view}`).toBe(keyed.get(view))
    }
  })

  it('make every table a shape delivers read-only, and no other', async () => {
    const db = await companionDb()
    const { rows } = await db.query<{
      table_name: string
      relkind: string
      guarded: boolean
    }>(`
      SELECT c.relname AS table_name, c.relkind,
        EXISTS (
          SELECT 1 FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
          WHERE t.tgrelid = c.oid AND p.proname = 'refuse_direct_write'
            AND NOT t.tgisinternal
        ) AS guarded
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
    `)
    const guarded = rows
      .filter((row) => row.guarded)
      .map((row) => row.table_name)
    expect(guarded.length).toBeGreaterThan(20)
    expect(guarded.sort()).toEqual(
      rows
        .filter(
          (row) => row.relkind === 'r' && shapeDefinitions[row.table_name],
        )
        .map((row) => row.table_name)
        .sort(),
    )
  })
})

describe('the scope reconciliation against the server', () => {
  it('asks for the function the server exposes to the signed-in user, and reads every key it answers', () => {
    const server = read('backend', 'db', 'init', '17_syncScope.sql')
    const agent = read('companion', 'src', 'agent', 'scope.ts')

    // the server: one function, for the signed-in user only
    expect(server).toMatch(/CREATE OR REPLACE FUNCTION sync_scope\(\)/)
    expect(server).toMatch(
      /GRANT EXECUTE ON FUNCTION sync_scope\(\) TO app_user;/,
    )
    expect(server).toMatch(
      /REVOKE EXECUTE ON FUNCTION sync_scope\(\) FROM PUBLIC, web_anon;/,
    )
    // the agent: that function, at PostgREST's address for it — and no other
    expect(
      [...agent.matchAll(/\/rpc\/(\w+)/g)].map((match) => match[1]),
    ).toEqual(['sync_scope'])

    // what the function builds is what the agent reads
    const answered = new Set(
      [...server.matchAll(/'(\w+)', to_jsonb\(/g)].map((match) => match[1]!),
    )
    const keysRead = new Set(
      [...agent.matchAll(/\bscope\.(\w+)/g)].map((match) => match[1]!),
    )
    expect(answered.size).toBeGreaterThan(0)
    expect([...keysRead].sort()).toEqual([...answered].sort())
  })
})
