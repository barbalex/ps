import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createIntl } from 'react-intl'

import { createTestDb } from './helpers/createTestDb.ts'
import {
  validationScopeNavSql,
  withValidationScopeNavs,
  type ValidationScope,
} from '../src/modules/validationScopes.ts'
import { validationScopeTitle } from '../src/modules/validationScopeTitle.tsx'
import {
  validationScopeQueueSql,
  validationRecordUrl,
  type ValidationQueueRow,
} from '../src/modules/validationQueue.ts'
import {
  isLegacyToValidateView,
  openValidationFilter,
} from '../src/modules/toValidateView.ts'
import { filterStringFromFilter } from '../src/modules/rowFilterSql.mjs'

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
      (
        await db.query<ValidationQueueRow>(validationScopeQueueSql, [
          ids.subproject,
          ids.reader,
          'en',
          'open',
          '',
          '',
          scope,
          place,
        ])
      ).rows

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
