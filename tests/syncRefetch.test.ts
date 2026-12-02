import { afterEach, describe, expect, it } from 'vitest'

import { clearForRefetch } from '../src/modules/syncRefetch.ts'
import { createTestDb } from './helpers/createTestDb.ts'

/**
 * The sync reads a table anew when its shape changes (must-refetch): the
 * table is cleared and the new snapshot applied in one transaction. The
 * browser database's foreign keys are deferred and act at the commit on every
 * row that was deleted — so a plain clear took the children of a cascading key
 * along and blanked the references of a set-null key, in every browser that
 * met a changed shape. clearForRefetch is the clear that keeps them.
 */

type Db = Awaited<ReturnType<typeof createTestDb>>['db']

// the three kinds of key the schema uses, deferred as in the schema
const seed = (db: Db) =>
  db.exec(`
    CREATE TEMP TABLE refetch_parent (id int PRIMARY KEY);
    CREATE TEMP TABLE refetch_cascade (
      id int PRIMARY KEY,
      parent_id int NOT NULL REFERENCES refetch_parent(id)
        ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
    );
    CREATE TEMP TABLE refetch_set_null (
      id int PRIMARY KEY,
      parent_id int REFERENCES refetch_parent(id)
        ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
    );
    CREATE TEMP TABLE refetch_no_action (
      id int PRIMARY KEY,
      parent_id int REFERENCES refetch_parent(id)
        ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
    );
    INSERT INTO refetch_parent VALUES (1), (2);
    INSERT INTO refetch_cascade VALUES (10, 1), (20, 2);
    INSERT INTO refetch_set_null VALUES (10, 1), (20, 2);
    INSERT INTO refetch_no_action VALUES (10, 1), (20, 2);
  `)

const rowsOf = async (db: Db) => {
  const cascade = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM refetch_cascade',
  )
  const setNull = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM refetch_set_null WHERE parent_id IS NOT NULL',
  )
  const noAction = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM refetch_no_action',
  )
  const setting = await db.query<{ setting: string }>(
    "SELECT current_setting('session_replication_role') AS setting",
  )
  return {
    cascade: cascade.rows[0]!.n,
    setNull: setNull.rows[0]!.n,
    noAction: noAction.rows[0]!.n,
    setting: setting.rows[0]!.setting,
  }
}

describe('clearForRefetch', () => {
  let ctx: Awaited<ReturnType<typeof createTestDb>> | null = null

  afterEach(async () => {
    await ctx?.db.close()
    ctx = null
  })

  it("the browser schema's keys are as the clear assumes: deferred, and cascading or set-null where children hang", async () => {
    ctx = await createTestDb()
    const { rows } = await ctx.db.query<{
      parent: string
      on_delete: string
      deferrable: boolean
      initially_deferred: boolean
      children: number
    }>(
      `SELECT c.confrelid::regclass::text AS parent,
              CASE c.confdeltype
                WHEN 'c' THEN 'cascade' WHEN 'n' THEN 'set null'
                WHEN 'a' THEN 'no action' WHEN 'r' THEN 'restrict'
              END AS on_delete,
              c.condeferrable AS deferrable,
              c.condeferred AS initially_deferred,
              count(*)::int AS children
       FROM pg_constraint c
       WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
         AND c.confrelid IN ('public.checks'::regclass, 'public.units'::regclass,
                             'public.wms_services'::regclass)
       GROUP BY 1, 2, 3, 4
       ORDER BY 1, 2`,
    )
    const key = (parent: string, onDelete: string) =>
      rows.find(
        (row) => row.parent === parent && row.on_delete === onDelete,
      )
    // a re-read of checks took its taxa, quantities and files along
    expect(key('checks', 'cascade')?.children).toBeGreaterThanOrEqual(3)
    // one of units blanked the projects' default units
    expect(key('units', 'set null')?.children).toBeGreaterThanOrEqual(7)
    // one of wms_services took its layers along
    expect(key('wms_services', 'cascade')?.children).toBeGreaterThanOrEqual(2)
    // and all of them only bite at the commit
    for (const row of rows) {
      expect(row.deferrable, `${row.parent} ${row.on_delete}`).toBe(true)
      expect(row.initially_deferred, `${row.parent} ${row.on_delete}`).toBe(true)
    }
  })

  it('a plain clear, then the snapshot, loses what refers to the table — what the sync did before', async () => {
    ctx = await createTestDb()
    const { db } = ctx
    await seed(db)
    await db.transaction(async (tx) => {
      await tx.query('DELETE FROM refetch_parent')
      await tx.query('INSERT INTO refetch_parent VALUES (1), (2)')
    })
    // the parent rows are back, their children and references are not
    expect(await rowsOf(db)).toEqual({
      cascade: 0,
      setNull: 0,
      noAction: 2,
      setting: 'origin',
    })
  })

  it('keeps the children and the references: only the table itself is emptied', async () => {
    ctx = await createTestDb()
    const { db } = ctx
    await seed(db)
    await db.transaction(async (tx) => {
      // the temporary tables live in the session's temp schema
      await clearForRefetch(tx, 'refetch_parent', 'pg_temp')
      // the snapshot: the same rows, one of them with a new value
      await tx.query('INSERT INTO refetch_parent VALUES (1), (2)')
    })
    expect(await rowsOf(db)).toEqual({
      cascade: 2,
      setNull: 2,
      noAction: 2,
      setting: 'origin',
    })
  })

  it('a row the snapshot does not bring back is gone, and its children with it — as their own shape would have it', async () => {
    ctx = await createTestDb()
    const { db } = ctx
    await seed(db)
    await db.transaction(async (tx) => {
      // the temporary tables live in the session's temp schema
      await clearForRefetch(tx, 'refetch_parent', 'pg_temp')
      await tx.query('INSERT INTO refetch_parent VALUES (1)')
    })
    const kept = await rowsOf(db)
    // what referred to the row that is gone is left to its own shape: the
    // clear neither deletes it (it may come back) nor can keep it consistent
    expect(kept).toEqual({
      cascade: 2,
      setNull: 2,
      noAction: 2,
      setting: 'origin',
    })
    // the setting is back to normal outside the transaction: a plain delete
    // cascades and sets null again (the no-action key rightly refuses it,
    // so its rows step aside for this)
    await db.query('DELETE FROM refetch_no_action')
    await db.query('DELETE FROM refetch_parent WHERE id = 1')
    const { rows } = await db.query<{
      cascade: number
      set_null: number
    }>(
      `SELECT (SELECT count(*)::int FROM refetch_cascade WHERE parent_id = 1) AS cascade,
              (SELECT count(*)::int FROM refetch_set_null WHERE id = 10 AND parent_id IS NULL) AS set_null`,
    )
    expect(rows[0]).toEqual({ cascade: 0, set_null: 1 })
  })
})
