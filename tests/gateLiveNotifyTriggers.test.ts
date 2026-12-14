import { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'

import {
  gateLiveNotifyTriggers,
  notifyLiveTables,
} from '../src/modules/gateLiveNotifyTriggers.ts'

it('gates new or changed notify functions without rewriting an unchanged one', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`
      CREATE TABLE sample (id int);
      CREATE FUNCTION _notify_sample() RETURNS trigger AS $$
        BEGIN RETURN NULL; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER sample_notify AFTER INSERT ON sample
        FOR EACH STATEMENT EXECUTE FUNCTION _notify_sample();
    `)
    const channel = await db.query<{ name: string }>(`
      SELECT 'table_change__' || relnamespace::text || '__' || oid::text AS name
      FROM pg_class WHERE oid = 'sample'::regclass
    `)
    const onNotify = vi.fn()
    await db.listen(channel.rows[0]!.name, onNotify)
    const version = async () => (await db.query<{ version: string }>(`
      SELECT xmin::text AS version FROM pg_proc WHERE oid = '_notify_sample()'::regprocedure
    `)).rows[0]!.version

    await gateLiveNotifyTriggers(db)
    const gatedVersion = await version()
    await gateLiveNotifyTriggers(db)
    expect(await version()).toBe(gatedVersion)

    await db.exec('INSERT INTO sample VALUES (1)')
    await vi.waitFor(() => expect(onNotify).toHaveBeenCalledTimes(1))
    await db.exec(`
      SET electric.syncing = 'true';
      INSERT INTO sample VALUES (2);
      SET electric.syncing = 'false';
      INSERT INTO sample VALUES (3);
    `)
    await vi.waitFor(() => expect(onNotify).toHaveBeenCalledTimes(2))

    await db.exec(`
      CREATE OR REPLACE FUNCTION _notify_sample() RETURNS trigger AS $$
        BEGIN RETURN NULL; END;
      $$ LANGUAGE plpgsql;
    `)
    await gateLiveNotifyTriggers(db)
    await db.exec('INSERT INTO sample VALUES (4)')
    await vi.waitFor(() => expect(onNotify).toHaveBeenCalledTimes(3))
  } finally {
    await db.close()
  }
})

it('notifies just the changed table on commit, never on rollback', async () => {
  const db = await PGlite.create()
  try {
    await db.exec('CREATE TABLE checks (id int); CREATE TABLE actions (id int)')
    const { rows } = await db.query<{ table_name: string; channel: string }>(`
      SELECT relname AS table_name,
        'table_change__' || relnamespace::text || '__' || oid::text AS channel
      FROM pg_class WHERE oid IN ('checks'::regclass, 'actions'::regclass)
    `)
    const checks = vi.fn(), actions = vi.fn()
    for (const row of rows) {
      await db.listen(row.channel, row.table_name === 'checks' ? checks : actions)
    }
    await db.transaction(async (tx) => {
      await notifyLiveTables(tx, ['checks', 'checks'])
      expect(checks).not.toHaveBeenCalled()
    })
    await vi.waitFor(() => expect(checks).toHaveBeenCalledTimes(1))
    await db.transaction(async (tx) => {
      await notifyLiveTables(tx, ['checks', 'actions'])
      await tx.rollback()
    })
    expect(checks).toHaveBeenCalledTimes(1)
    expect(actions).not.toHaveBeenCalled()
  } finally {
    await db.close()
  }
})
