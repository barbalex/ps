import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { apfloraRowOrder } from '../backend/db/apfloraRowOrder.mjs'
import {
  datedTables,
  projectOrderColumn,
  projectRowOrder,
  rowOrderId,
  siblingQuery,
  type DatedTable,
  type ProjectOrderRow,
} from '../src/modules/rowOrder.ts'
import { spatialListQuery } from '../src/modules/spatialListQuery.ts'
import {
  validationScopeOrderSql,
  type ValidationScopeOrder,
} from '../src/modules/validationScopes.ts'
import {
  validationScopeQueueQuery,
  type ValidationQueueRow,
} from '../src/modules/validationQueue.ts'

// The order of a project's dated collections, end to end on the real schema:
// the newest on top where a project designs nothing, apf2's order where it is
// imported from apf2 — and the same in the list, in the previous and next
// arrows and in the validation queue.

const rowId = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`
const IMPORTED = [
  '0195a101-0000-7000-8000-000000000001',
  '0195a101-0000-7000-8000-000000000101',
]
// the column each table's rows hang on
const parents = {
  checks: 'place_id',
  actions: 'place_id',
  check_reports: 'place_id',
  action_reports: 'place_id',
  goal_reports: 'goal_id',
  subproject_reports: 'subproject_id',
  goals: 'subproject_id',
  project_reports: 'project_id',
  observations: 'observation_import_id',
} as const
// the four rows of every table: 2024, 2026, 2026 and none. Ties fall to the
// label and then to the id, so rows of one year keep their order
const newestFirst: Record<DatedTable, number[]> = {
  checks: [2, 3, 1, 4],
  actions: [2, 3, 1, 4],
  // the rows of one year by name: "2026: A" before "2026: Z"
  goals: [3, 2, 1, 4],
  goal_reports: [2, 3, 1, 4],
  check_reports: [2, 3, 1, 4],
  action_reports: [2, 3, 1, 4],
  subproject_reports: [2, 3, 1, 4],
  project_reports: [2, 3, 1, 4],
  // by the date the label starts with
  observations: [2, 3, 1, 4],
}
const asInApf2: Record<DatedTable, number[]> = {
  // apf2's year before its date — and the first row's year is 2027
  checks: [3, 2, 1, 4],
  actions: [1, 3, 2, 4],
  goals: [1, 3, 2, 4],
  goal_reports: [1, 2, 3, 4],
  check_reports: [1, 2, 3, 4],
  action_reports: [1, 2, 3, 4],
  subproject_reports: [1, 2, 3, 4],
  project_reports: [1, 2, 3, 4],
  // apf2's observations: the date descending, then the author
  observations: [3, 2, 1, 4],
}

let fixture: TestFixture
let importId: string

// where the rows of a table live. checks, actions and their reports take the
// fixture's other place: its place comes with an action of its own
const parentOf = (table: DatedTable) =>
  table === 'goal_reports' ? rowId(1)
  : table === 'project_reports' ? fixture.ids.project
  : table === 'observations' ? importId
  : ['goals', 'subproject_reports'].includes(table) ? fixture.ids.subproject
  : fixture.ids.otherPlace

beforeAll(async () => {
  fixture = await createTestDb()
  const { db, ids } = fixture
  importId = randomUUID()
  await db.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query(
      'INSERT INTO observation_imports (observation_import_id, subproject_id) VALUES ($1, $2)',
      [importId, ids.subproject],
    )
    const years = [2024, 2026, 2026, null]
    const dates = ['2024-06-01', '2026-06-01', '2026-01-01', null]
    const names = ['A', 'Z', 'A', null]
    // an observation has no date column: its date is a field, and the label
    // the import gives it starts with it
    const observations = [
      { label: '2024.01.01: A', data: { datum: '2024-01-01', autor: 'A' } },
      { label: '2026.05.05: Z', data: { datum: '2026-05-05', autor: 'Z' } },
      { label: '2026.05.05: A', data: { datum: '2026-05-05', autor: 'A' } },
      { label: null, data: {} },
    ]
    for (const table of datedTables) {
      const parent = parentOf(table)
      for (const n of [1, 2, 3, 4]) {
        const withDate = table === 'checks' || table === 'actions'
        const data =
          table === 'checks' ? { apflora_jahr: n === 1 ? 2027 : years[n - 1] }
          : table === 'observations' ? observations[n - 1]!.data
          : {}
        const columns =
          withDate ? ['date', 'data']
          : table === 'observations' ? ['label', 'data']
          : table === 'goals' ? ['year', 'name']
          : ['year']
        const values =
          withDate ? [dates[n - 1], data]
          : table === 'observations' ? [observations[n - 1]!.label, data]
          : table === 'goals' ? [years[n - 1], names[n - 1]]
          : [years[n - 1]]
        const params = [rowId(n), parent, ...values]
        await tx.query(
          `INSERT INTO ${table} (${rowOrderId(table)}, ${parents[table]}, ${columns.join(', ')})
           VALUES (${params.map((_, i) => `$${i + 1}`).join(', ')})`,
          params,
        )
      }
    }
  })
})
afterAll(async () => {
  await fixture.db.close()
})

// the list, as its nav data builds it (useGoalsNavData and its siblings)
const list = async (
  table: DatedTable,
  project: ProjectOrderRow | undefined,
) => {
  const order = projectRowOrder(table, project, 2)
  const sql = spatialListQuery({
    open: true,
    select: `${rowOrderId(table)} AS id, label, ${order.sourceColumns.join(', ')}`,
    from: table,
    where: `${parents[table]} = $1`,
    filter: '',
    orderBy: order.sql,
    listFields: ['id', 'label'],
  })
  const { rows } = await fixture.db.query<{ id: string }>(sql, [
    parentOf(table),
    ...order.params,
  ])
  return rows.map((row) => Number(row.id.at(-1)))
}

// the previous and next arrows (useSiblingRows)
const arrows = async (
  table: DatedTable,
  project: ProjectOrderRow | undefined,
) => {
  const query = siblingQuery(table, project, `${parents[table]} = $1`, [
    parentOf(table),
  ])
  const { rows } = await fixture.db.query<Record<string, string>>(
    query.sql,
    query.params,
  )
  return rows.map((row) => Number(row[rowOrderId(table)].at(-1)))
}

// the scoped validation queue (validationScopeQueueQuery)
const queue = async (
  table: 'goals' | 'check_reports',
  project: ProjectOrderRow | undefined,
) => {
  const place = table === 'check_reports' ? fixture.ids.otherPlace : null
  const config = await fixture.db.query<ValidationScopeOrder>(
    validationScopeOrderSql,
    [fixture.ids.subproject, place, 'en', table],
  )
  const query = validationScopeQueueQuery({
    ...config.rows[0]!,
    [projectOrderColumn(table)]: project?.[projectOrderColumn(table)] ?? null,
  })
  const { rows } = await fixture.db.query<ValidationQueueRow>(query.sql, [
    fixture.ids.subproject,
    fixture.ids.reader,
    'en',
    'open',
    '',
    '',
    table,
    place,
    null,
    ...query.params,
  ])
  return rows.map((row) => Number(row.row_id.at(-1)))
}

describe('the order of a project’s dated collections', () => {
  it.each(datedTables)(
    'shows the newest %s on top where nothing is designed',
    async (table) => {
      expect(await list(table, undefined)).toEqual(newestFirst[table])
      // the arrows walk the list
      expect(await arrows(table, undefined)).toEqual(newestFirst[table])
    },
  )

  it.each(datedTables)(
    'shows %s as apf2 does in a project imported from it',
    async (table) => {
      const project = { [projectOrderColumn(table)]: apfloraRowOrder[table] }
      expect(await list(table, project)).toEqual(asInApf2[table])
      expect(await arrows(table, project)).toEqual(asInApf2[table])
    },
  )

  it('keeps a row without a date last whatever is designed', async () => {
    expect(
      await list('checks', { checks_order_by: 'column:date DESC' }),
    ).toEqual([2, 3, 1, 4])
    expect(await list('checks', { checks_order_by: 'column:date' })).toEqual([
      1, 3, 2, 4,
    ])
    // two of the designer's own columns: by name, the newest year first
    expect(
      await list('goals', { goals_order_by: 'column:name,column:year DESC' }),
    ).toEqual([3, 1, 2, 4])
  })

  it('orders observations by their label — the only date they carry', async () => {
    // "2024.01.01: A" (1), then "2026.05.05: A" (3) and "2026.05.05: Z" (2)
    const oldestFirst = { observations_order_by: 'column:label' }
    expect(await list('observations', oldestFirst)).toEqual([1, 3, 2, 4])
    expect(await arrows('observations', oldestFirst)).toEqual([1, 3, 2, 4])
    const newestFirstByLabel = {
      observations_order_by: 'column:label DESC',
    }
    expect(await list('observations', newestFirstByLabel)).toEqual([2, 3, 1, 4])
    expect(await arrows('observations', newestFirstByLabel)).toEqual([
      2, 3, 1, 4,
    ])
  })

  it('orders the validation queue like the list', async () => {
    const { db, ids } = fixture
    await db.query(
      'UPDATE projects SET validate_goals = true WHERE project_id = $1',
      [ids.project],
    )
    await db.query(
      `INSERT INTO place_levels (project_id, level, check_reports, validate_check_reports)
       VALUES ($1, 1, true, true)`,
      [ids.project],
    )
    await db.query(
      "UPDATE goals SET validation_state = 'to_validate' WHERE subproject_id = $1",
      [ids.subproject],
    )
    await db.query(
      "UPDATE check_reports SET validation_state = 'to_validate' WHERE place_id = $1",
      [ids.otherPlace],
    )
    for (const table of ['goals', 'check_reports'] as const) {
      for (const designed of [false, true]) {
        const project =
          designed ?
            { [projectOrderColumn(table)]: apfloraRowOrder[table] }
          : undefined
        expect(await queue(table, project)).toEqual(await list(table, project))
      }
    }
  })
})

describe('the order of imported apflora projects', () => {
  const patch = () =>
    readFileSync(
      new URL('../backend/db/init/33_apfloraRowOrder.sql', import.meta.url),
      'utf8',
    )

  it('is the same in the generator and in the patch for the pinned public seed', () => {
    for (const table of datedTables) {
      const column = projectOrderColumn(table)
      expect(patch()).toContain(
        `${column} = coalesce(${column}, '${apfloraRowOrder[table]}')`,
      )
    }
    expect(Object.keys(apfloraRowOrder).sort()).toEqual([...datedTables].sort())
  })

  it('is given to both imported projects where nothing is designed, and only once', async () => {
    const { db } = fixture
    await db.query(
      'INSERT INTO projects (project_id, goals_order_by) VALUES ($1, $2), ($3, NULL)',
      [IMPORTED[0], 'column:name DESC', IMPORTED[1]],
    )
    await db.exec(patch())
    await db.exec(patch())
    const rows = await db.query<Record<string, string | null>>(
      'SELECT * FROM projects WHERE project_id = ANY($1::uuid[]) ORDER BY project_id',
      [IMPORTED],
    )
    expect(rows.rows).toHaveLength(2)
    for (const row of rows.rows) {
      for (const table of datedTables) {
        // the designer's order of the first project's goals stays
        expect(row[projectOrderColumn(table)]).toBe(
          row.project_id === IMPORTED[0] && table === 'goals' ?
            'column:name DESC'
          : apfloraRowOrder[table],
        )
      }
    }
    // a project that is not imported keeps what it has: nothing
    const own = await db.query<{ goals_order_by: string | null }>(
      'SELECT goals_order_by FROM projects WHERE project_id = $1',
      [fixture.ids.project],
    )
    expect(own.rows[0]!.goals_order_by).toBeNull()
  })
})
