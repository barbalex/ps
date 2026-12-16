import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createIntl } from 'react-intl'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb } from './helpers/createTestDb.ts'
import {
  validationScopeNavSql,
  validationScopeOrderSql,
  withValidationScopeNavs,
  type ValidationScope,
  type ValidationScopeOrder,
} from '../src/modules/validationScopes.ts'
import { validationScopeTitle } from '../src/modules/validationScopeTitle.tsx'
import {
  validationScopeQueueQuery,
  validationRecordUrl,
  nextValidationRecord,
  type ValidationQueueRow,
} from '../src/modules/validationQueue.ts'
import {
  isLegacyToValidateView,
  openValidationFilter,
} from '../src/modules/toValidateView.ts'
import { filterStringFromFilter } from '../src/modules/rowFilterSql.mjs'
import { spatialListQuery } from '../src/modules/spatialListQuery.ts'
import { viewListQuery } from '../src/modules/tableViewRowOrder.ts'
import {
  placeRowOrder,
  projectOrderColumn,
  projectRowOrder,
} from '../src/modules/rowOrder.ts'

const scopedRows = async (
  db: PGlite,
  subproject: string,
  user: string,
  scope: string,
  place: string | null,
  current: string | null = null,
) => {
  const config = await db.query<ValidationScopeOrder>(validationScopeOrderSql, [
    subproject,
    place,
    'en',
    scope,
  ])
  if (!config.rows[0]) return []
  const query = validationScopeQueueQuery(config.rows[0])
  return (
    await db.query<ValidationQueueRow>(query.sql, [
      subproject,
      user,
      'en',
      'open',
      '',
      '',
      scope,
      place,
      current,
      ...query.params,
    ])
  ).rows
}

it('scopes goals and reports to their source, including inline reports and returned rows', async () => {
  const { db, ids } = await createTestDb()
  try {
    await db.query(
      `UPDATE projects SET validate_goals=true, validate_goal_reports=true,
      validate_subproject_reports=true WHERE project_id=$1`,
      [ids.project],
    )
    const goal = randomUUID()
    const otherGoal = randomUUID()
    await db.query(
      `INSERT INTO goals(goal_id,subproject_id,name) VALUES($1,$3,'B'),($2,$3,'A')`,
      [goal, otherGoal, ids.subproject],
    )
    await db.query(
      `INSERT INTO goal_reports(goal_id,label) VALUES($1,'B'),($1,'A'),($2,'Other goal')`,
      [goal, otherGoal],
    )
    await db.query(
      `INSERT INTO subproject_reports(subproject_id,year) VALUES($1,2026),($1,2024)`,
      [ids.subproject],
    )
    await db.exec(
      "UPDATE goal_reports SET validation_state='returned', validation_comment='Explain' WHERE label='B'",
    )
    const root = await db.query<ValidationScope & { count: number }>(
      validationScopeNavSql,
      [ids.subproject, null, 'en'],
    )
    expect(root.rows.map((r) => [r.id, r.count])).toEqual([
      ['goals', 2],
      ['subproject_reports', 2],
    ])
    const child = await db.query<ValidationScope & { count: number }>(
      validationScopeNavSql,
      [ids.subproject, goal, 'en'],
    )
    expect(child.rows.map((r) => [r.id, r.count])).toEqual([
      ['goal_reports', 2],
    ])
    expect(
      (await db.query(validationScopeNavSql, [ids.subproject, ids.place, 'en']))
        .rows,
    ).toHaveLength(0)
    for (const [table, parent, path] of [
      ['goals', null, 'goals'],
      ['subproject_reports', null, 'reports'],
      ['goal_reports', goal, `goals/${goal}/reports`],
    ] as const) {
      const queue = await scopedRows(
        db,
        ids.subproject,
        ids.designer,
        table,
        parent,
      )
      expect(queue).toHaveLength(2)
      expect(queue.every((r) => r.can_validate)).toBe(true)
      // the list's own order, as its nav data builds it
      const order = projectRowOrder(table, undefined)
      const source = await db.query<{ id: string }>(
        spatialListQuery({
          open: true,
          select: `${
            table === 'goals' ? 'goal_id'
            : table === 'goal_reports' ? 'goal_report_id'
            : 'subproject_report_id'
          } AS id, label, ${order.sourceColumns.join(', ')}`,
          from: table,
          where: `${table === 'goal_reports' ? 'goal_id' : 'subproject_id'}=$1`,
          filter: '',
          orderBy: order.sql,
          listFields: ['id', 'label'],
        }),
        [parent ?? ids.subproject, ...order.params],
      )
      expect(queue.map((r) => r.row_id)).toEqual(source.rows.map((r) => r.id))
      expect(validationRecordUrl(queue[0])).toBe(
        `/data/projects/${ids.project}/subprojects/${ids.subproject}/${path}/${queue[0].row_id}`,
      )
      expect(
        withValidationScopeNavs(
          [{ id: path.split('/').at(-1)! }, { id: 'files' }],
          [{ id: `validation/${table}`, table_name: table, view_id: null }],
        ).map((r) => r.id),
      ).toEqual([path.split('/').at(-1), `validation/${table}`, 'files'])
    }
    // A report queue remains offered when reports are displayed inside a goal.
    expect(
      (await db.query(validationScopeNavSql, [ids.subproject, goal, 'en']))
        .rows,
    ).toHaveLength(1)
    await db.query(
      'UPDATE projects SET validate_goal_reports=false WHERE project_id=$1',
      [ids.project],
    )
    expect(
      (await db.query(validationScopeNavSql, [ids.subproject, goal, 'en']))
        .rows,
    ).toHaveLength(0)
  } finally {
    await db.close()
  }
}, 120_000)

it('orders actions to validate like the ordinary actions list, not by UUID', async () => {
  const { db, ids } = await createTestDb()
  try {
    await db.query(
      `INSERT INTO place_levels (project_id, level, actions, validate_actions)
       VALUES ($1, 1, true, true)`,
      [ids.project],
    )
    await db.transaction(async (tx) => {
      await tx.exec("SET LOCAL electric.syncing = 'true'")
      for (const [id, date, state] of [
        ['00000000-0000-4000-8000-000000000001', '2026-01-01', 'to_validate'],
        ['00000000-0000-4000-8000-000000000002', '2024-01-01', 'returned'],
        ['00000000-0000-4000-8000-000000000003', '2025-01-01', 'to_validate'],
        ['00000000-0000-4000-8000-000000000004', '2023-01-01', 'validated'],
      ]) {
        await tx.query(
          'INSERT INTO actions (action_id, place_id, date, validation_state) VALUES ($1,$2,$3,$4)',
          [id, ids.place, date, state],
        )
      }
    })
    // the ordinary actions list's order, as its nav data builds it
    const order = projectRowOrder('actions', undefined)
    const source = await db.query<{ id: string }>(
      spatialListQuery({
        open: true,
        select: `action_id AS id, label, ${order.sourceColumns.join(', ')}`,
        from: 'actions',
        where: 'place_id = $1',
        filter: "validation_state IN ('to_validate', 'returned')",
        orderBy: order.sql,
        listFields: ['id', 'label'],
      }),
      [ids.place, ...order.params],
    )
    // without a design the newest is on top, and a row without a date last
    expect(source.rows.map((row) => row.id.slice(-1))).toEqual(['1', '3', '2'])
    const queue = await scopedRows(
      db,
      ids.subproject,
      ids.reader,
      'actions',
      ids.place,
    )
    expect(queue.map((row) => row.row_id)).toEqual(
      source.rows.map((row) => row.id),
    )
    const current = queue[1]
    expect(nextValidationRecord(queue, current)?.row_id).toBe(queue[2].row_id)
    expect(nextValidationRecord(queue, queue[2])?.row_id).toBe(queue[0].row_id)
    await db.query(
      "UPDATE actions SET validation_state='validated' WHERE action_id=$1",
      [current.row_id],
    )
    const after = await scopedRows(
      db,
      ids.subproject,
      ids.reader,
      'actions',
      ids.place,
      current.row_id,
    )
    expect(after.map((row) => row.row_id)).not.toContain(current.row_id)
    expect(nextValidationRecord(after, current)?.row_id).toBe(queue[2].row_id)
  } finally {
    await db.close()
  }
}, 120_000)

it.each(['checks', 'actions'] as const)(
  'orders a %s validation view by its own labels and configured order',
  async (table) => {
    const { db, ids } = await createTestDb()
    try {
      const viewId = randomUUID()
      const field = "number%'$1\\"
      const view = {
        label_recipe: [{ type: 'field', value: 'data:title' }],
        order_by: null as string | null,
      }
      await db.query(
        `INSERT INTO table_views (table_view_id,project_id,table_name,label_recipe)
         VALUES ($1,$2,$3,$4)`,
        [viewId, ids.project, table, view.label_recipe],
      )
      await db.query(
        `INSERT INTO place_levels (project_id,level,checks,actions,table_views,validate_table_views)
         VALUES ($1,1,true,true,$2,$2)`,
        [ids.project, { [viewId]: true }],
      )
      await db.transaction(async (tx) => {
        await tx.exec("SET LOCAL electric.syncing = 'true'")
        for (const [title, number, date] of [
          ['Z', '2', '2026-01-01'],
          ['A', '10', '2024-01-01'],
          ['B', '2', '2025-01-01'],
          ['C', null, null],
        ]) {
          await tx.query(
            `INSERT INTO ${table} (place_id,date,data,validation_state) VALUES ($1,$2,$3,'to_validate')`,
            [ids.place, date, { title, [field]: number }],
          )
        }
      })
      for (const [viewOrder, projectOrder, expected] of [
        // without a design of its own the view shows the newest on top
        [null, null, ['Z', 'B', 'A', 'C']],
        // without a design of its own the view takes its project's
        [null, 'data:title ASC', ['A', 'B', 'C', 'Z']],
        // a view's own design comes before its project's
        [
          `data:${field},column:date DESC`,
          'data:title ASC',
          ['Z', 'B', 'A', 'C'],
        ],
      ] as const) {
        view.order_by = viewOrder
        await db.query(
          'UPDATE table_views SET order_by=$1 WHERE table_view_id=$2',
          [viewOrder, viewId],
        )
        await db.query(
          `UPDATE projects SET ${projectOrderColumn(table)}=$1 WHERE project_id=$2`,
          [projectOrder, ids.project],
        )
        const project = { [projectOrderColumn(table)]: projectOrder }
        const query = viewListQuery(
          table,
          view,
          ids.place,
          true,
          '',
          filterStringFromFilter(openValidationFilter),
          project,
        )
        const source = await db.query<{ id: string; label: string }>(
          query.sql,
          query.params,
        )
        const queue = await scopedRows(
          db,
          ids.subproject,
          ids.reader,
          viewId,
          ids.place,
        )
        expect(
          queue.map(({ row_id, label }) => ({ id: row_id, label })),
        ).toEqual(source.rows.map(({ id, label }) => ({ id, label })))
        expect(queue.map((row) => row.label)).toEqual(expected)
      }
    } finally {
      await db.close()
    }
  },
  120_000,
)

it('uses place level ordering and its legacy fallback, and shows the newest observation on top', async () => {
  const { db, ids } = await createTestDb()
  try {
    await db.query(
      `INSERT INTO place_levels (project_id,level,validate_places) VALUES ($1,2,true)`,
      [ids.project],
    )
    await db.transaction(async (tx) => {
      await tx.exec("SET LOCAL electric.syncing = 'true'")
      for (const [name, number] of [
        ['A', '10'],
        ['Z', '2'],
        ['B', null],
      ]) {
        await tx.query(
          `INSERT INTO places (subproject_id,parent_id,level,name,data,validation_state)
           VALUES ($1,$2,2,$3,$4,'to_validate')`,
          [ids.subproject, ids.place, name, { number }],
        )
      }
    })
    for (const [level, legacy] of [
      ['data:number DESC', null],
      [null, ['number']],
    ] as const) {
      await db.query(
        'UPDATE place_levels SET order_by=$1 WHERE project_id=$2 AND level=2',
        [level, ids.project],
      )
      await db.query(
        'UPDATE projects SET places_order_by=$1 WHERE project_id=$2',
        [legacy, ids.project],
      )
      const order = placeRowOrder(level, legacy, 2)
      const source = await db.query<{ id: string }>(
        spatialListQuery({
          open: true,
          select: ['place_id AS id', 'label', ...order.sourceColumns].join(
            ', ',
          ),
          from: 'places',
          where: 'parent_id=$1',
          filter: '',
          orderBy: order.sql,
        }),
        [ids.place, ...order.params],
      )
      const queue = await scopedRows(
        db,
        ids.subproject,
        ids.reader,
        'places',
        ids.place,
      )
      expect(queue.map((row) => row.row_id)).toEqual(
        source.rows.map((row) => row.id),
      )
      expect(queue).toHaveLength(3)
    }
    await db.query(
      'UPDATE projects SET validate_observations=true WHERE project_id=$1',
      [ids.project],
    )
    const observationImport = randomUUID()
    await db.query(
      'INSERT INTO observation_imports (observation_import_id,subproject_id) VALUES ($1,$2)',
      [observationImport, ids.subproject],
    )
    await db.query(
      `INSERT INTO observations (observation_id,observation_import_id,label)
       VALUES ('00000000-0000-4000-8000-000000000001',$1,'2024.01.01: A'),
         ('00000000-0000-4000-8000-000000000002',$1,'2026.05.05: Z'),
         ('00000000-0000-4000-8000-000000000003',$1,null)`,
      [observationImport],
    )
    const queue = await scopedRows(
      db,
      ids.subproject,
      ids.reader,
      'observations',
      null,
    )
    // an observation has no date column: the newest on top by the date its
    // label starts with, a row without a label last
    expect(queue.map((row) => row.label)).toEqual([
      '2026.05.05: Z',
      '2024.01.01: A',
      '00000000-0000-4000-8000-000000000003',
    ])
  } finally {
    await db.close()
  }
}, 120_000)

it('places validation nodes after their source without changing the configured view order', () => {
  const scopes: (Pick<ValidationScope, 'table_name' | 'view_id'> & {
    id: string
  })[] = [
    { id: 'validation/actions', table_name: 'actions', view_id: null },
    { id: 'validation/first', table_name: 'checks', view_id: 'first' },
    { id: 'validation/second', table_name: 'checks', view_id: 'second' },
    { id: 'validation/checks', table_name: 'checks', view_id: null },
    { id: 'validation/places', table_name: 'places', view_id: null },
    { id: 'validation/meadows', table_name: 'places', view_id: 'meadows' },
  ]
  const navs = [
    'place',
    'places',
    'checks',
    'table-views/second/checks',
    'table-views/first/checks',
    'actions',
    'table-views/meadows',
    'files',
  ]
  expect(
    withValidationScopeNavs(
      navs.map((id) => ({ id })),
      scopes,
    ).map((nav) => nav.id),
  ).toEqual([
    'place',
    'places',
    'validation/places',
    'validation/meadows',
    'checks',
    'validation/checks',
    'table-views/second/checks',
    'validation/second',
    'table-views/first/checks',
    'validation/first',
    'actions',
    'validation/actions',
    'table-views/meadows',
    'files',
  ])
  expect(
    withValidationScopeNavs(
      [
        'places',
        'goals',
        'observation-imports',
        'observations-to-assess',
        'observations-not-to-assign',
        'files',
      ].map((id) => ({ id })),
      [
        {
          id: 'validation/observations',
          table_name: 'observations',
          view_id: null,
        },
        { id: 'validation/places', table_name: 'places', view_id: null },
      ],
    ).map((nav) => nav.id),
  ).toEqual([
    'places',
    'validation/places',
    'goals',
    'observation-imports',
    'observations-to-assess',
    'observations-not-to-assign',
    'validation/observations',
    'files',
  ])

  expect(
    withValidationScopeNavs(
      [{ id: 'subproject' }, { id: 'files' }],
      [
        {
          id: 'validation/subproject_reports',
          table_name: 'subproject_reports',
          view_id: null,
        },
      ],
    ).map((nav) => nav.id),
  ).toEqual(['subproject', 'files'])
})

it('automatically lists enabled tables and views, with scoped pending and returned rows at both levels', async () => {
  const { db, ids } = await createTestDb()
  try {
    const view = randomUUID(),
      overlap = randomUUID(),
      placeView = randomUUID()
    const child = randomUUID(),
      child2 = randomUUID(),
      sibling = randomUUID()
    const pending = randomUUID(),
      returned = randomUUID(),
      other = randomUUID()
    await db.query(
      `INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_en, filter)
       VALUES ($1,$4,'checks','Surveys','[{"data.kind":{"$eq":"survey"}}]'),
       ($2,$4,'checks','Other surveys','[{"data.kind":{"$eq":"survey"}}]'),
       ($3,$4,'places','Meadows','[{"data.kind":{"$eq":"meadow"}}]')`,
      [view, overlap, placeView, ids.project],
    )
    await db.query(
      `INSERT INTO place_levels (project_id, level, name_plural_en, checks, actions,
        validate_places, validate_checks, validate_actions, table_views, validate_table_views)
       VALUES ($1,1,'Populations',true,false,true,false,false,$2,$2),
         ($1,2,'Plots',true,true,true,false,true,$3,$3)`,
      [
        ids.project,
        { [view]: true, [overlap]: true },
        { [view]: true, [placeView]: true },
      ],
    )
    await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ role: 'app_user', user_id: ids.designer }),
    ])
    await db.query(
      `INSERT INTO places (place_id, subproject_id, parent_id, level, data)
       VALUES ($1,$4,$5,2,'{"kind":"meadow"}'),($2,$4,$5,2,'{}'),($3,$4,NULL,1,'{}')`,
      [child, child2, sibling, ids.subproject, ids.place],
    )
    await db.query(
      `INSERT INTO checks (check_id, place_id, data) VALUES
       ($1,$4,'{"kind":"survey"}'),($2,$4,'{"kind":"survey"}'),($3,$4,'{"kind":"other"}')`,
      [pending, returned, other, ids.place],
    )
    await db.query(
      `UPDATE checks SET validation_state='returned', validation_comment='Explain' WHERE check_id=$1`,
      [returned],
    )
    await db.query(
      `UPDATE places SET validation_state='returned', validation_comment='Explain' WHERE place_id=$1`,
      [child],
    )
    const nav = async (place: string | null = null) =>
      (
        await db.query<ValidationScope & { count: number }>(
          validationScopeNavSql,
          [ids.subproject, place, 'en'],
        )
      ).rows
    const queue = async (scope: string, place: string | null) =>
      scopedRows(db, ids.subproject, ids.reader, scope, place)

    expect(
      (await nav()).map(({ id, name, count }) => ({ id, name, count })),
    ).toEqual([{ id: 'places', name: 'Populations', count: 1 }])
    const underParent = await nav(ids.place)
    expect(underParent.map(({ id, count }) => [id, count])).toEqual(
      expect.arrayContaining([
        [view, 2],
        [overlap, 2],
        ['places', 2],
        [placeView, 1],
      ]),
    )
    expect(underParent).toHaveLength(4)
    const rows = await queue(view, ids.place)
    expect(rows.map((row) => row.row_id).sort()).toEqual(
      [pending, returned].sort(),
    )
    expect(rows.every((row) => row.view_id === view && !row.can_validate)).toBe(
      true,
    )
    expect(validationRecordUrl(rows[0])).toContain(
      `/table-views/${view}/checks/`,
    )
    expect(
      (await queue(placeView, ids.place)).map((row) => row.row_id),
    ).toEqual([child])
    expect(
      validationRecordUrl((await queue(placeView, ids.place))[0]),
    ).toContain(`/places/${ids.place}/places/${child}/table-views/${placeView}`)
    expect(await queue(view, sibling)).toEqual([])
    expect((await nav(child)).map((scope) => scope.id)).toEqual([
      'actions',
      view,
    ])
    expect(await queue(randomUUID(), ids.place)).toEqual([])

    // A renamed view and its changed filter are read, not copied to another view.
    await db.query(
      `UPDATE table_views SET name_plural_en='Field surveys', filter='[{"data.kind":{"$eq":"other"}}]' WHERE table_view_id=$1`,
      [view],
    )
    expect(
      (await nav(ids.place)).find((scope) => scope.id === view),
    ).toMatchObject({ name: 'Field surveys', count: 0 })
    expect(await queue(view, ids.place)).toEqual([])
    await db.query(
      `UPDATE place_levels SET validate_checks=true WHERE project_id=$1 AND level=1`,
      [ids.project],
    )
    expect(
      (await nav(ids.place)).find((scope) => scope.id === 'checks')?.count,
    ).toBe(2)
    await db.query(
      `UPDATE place_levels SET table_views='{}', validate_checks=false WHERE project_id=$1 AND level=1`,
      [ids.project],
    )
    expect(
      (await nav(ids.place)).every((scope) => scope.table_name === 'places'),
    ).toBe(true)
    expect(await queue(overlap, ids.place)).toEqual([])

    const observationImport = randomUUID(),
      observation = randomUUID()
    await db.query(
      `UPDATE projects SET validate_observations=true WHERE project_id=$1`,
      [ids.project],
    )
    await db.query(
      `INSERT INTO observation_imports (observation_import_id,subproject_id) VALUES ($1,$2)`,
      [observationImport, ids.subproject],
    )
    await db.query(
      `INSERT INTO observations (observation_id,observation_import_id) VALUES ($1,$2)`,
      [observation, observationImport],
    )
    expect(
      (await nav()).find((scope) => scope.id === 'observations')?.count,
    ).toBe(1)
    expect(
      (await queue('observations', null)).map((row) => row.row_id),
    ).toEqual([observation])
    expect(await queue('observations', ids.place)).toEqual([])

    const intl = createIntl({
      locale: 'en',
      messages: { validationScopeTitle: '{name} to validate' },
    })
    expect(
      validationScopeTitle(
        underParent.find((scope) => scope.id === placeView)!,
        intl.formatMessage,
      ),
    ).toBe('Meadows to validate')
  } finally {
    await db.close()
  }
}, 120_000)

it('keeps old generated links open to returned rows without changing custom pending-only views', async () => {
  const view = {
    filter: [{ validation_state: { $eq: 'to_validate' } }],
    name_plural_de: 'Zu validieren',
    name_plural_en: 'To validate',
    name_plural_fr: 'À valider',
    name_plural_it: 'Da validare',
  }
  expect(isLegacyToValidateView(view)).toBe(true)
  expect(
    isLegacyToValidateView({ ...view, name_plural_en: 'My pending checks' }),
  ).toBe(false)
  const { db } = await createTestDb()
  try {
    const rows = await db.query<{ validation_state: string }>(`
      SELECT validation_state FROM (VALUES ('to_validate'),('returned'),('validated'),(NULL)) s(validation_state)
      WHERE ${filterStringFromFilter(openValidationFilter)}`)
    expect(rows.rows.map((row) => row.validation_state)).toEqual([
      'to_validate',
      'returned',
    ])
  } finally {
    await db.close()
  }
}, 120_000)
