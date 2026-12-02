import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb } from './helpers/createTestDb.ts'

/**
 * A new publication's label is pre-filled with the project and the layer —
 * "apflora – Kontrollen". The owner of the project is not part of it: a
 * collection is told apart by its id, and the name is what GIS users read.
 */

import { createVectorLayerPublication } from '../src/modules/createVectorLayerPublication.ts'
import { operationsQueueAtom, pgliteDbAtom, store } from '../src/store.ts'

const ids = {
  account: '61000000-0000-7000-8000-000000000001',
  ownedProject: '11000000-0000-7000-8000-000000000001',
  unnamedProject: '11000000-0000-7000-8000-000000000002',
  ownedLayer: '81000000-0000-7000-8000-000000000001',
  unnamedLayer: '81000000-0000-7000-8000-000000000002',
  missingLayer: '81000000-0000-7000-8000-0000000000ff',
}

let db: PGlite
let writerId: string

beforeAll(async () => {
  const fixture = await createTestDb()
  db = fixture.db
  writerId = fixture.ids.writer
  // an account, and a project it owns: the account's label (which the schema
  // derives from its e-mail and type, "writer@example.com (free)" here) must
  // not reach the publication's label
  await db.exec(`
    INSERT INTO accounts (account_id, user_id, email, type)
    VALUES ('${ids.account}', '${writerId}', 'writer@example.com', 'free');

    INSERT INTO projects (project_id, name, account_id)
    VALUES ('${ids.ownedProject}', 'apflora', '${ids.account}'),
           ('${ids.unnamedProject}', NULL, NULL);

    INSERT INTO vector_layers (vector_layer_id, project_id, type, name, label_de, label_en, properties)
    VALUES ('${ids.ownedLayer}', '${ids.ownedProject}', 'upload', 'kontrollen', 'Kontrollen', 'Checks', '["Name"]'),
           ('${ids.unnamedLayer}', '${ids.unnamedProject}', 'upload', 'kontrollen', 'Kontrollen', NULL, '["Name"]');
  `)
  store.set(pgliteDbAtom, db)
})
afterAll(() => db?.close())

beforeEach(() => {
  store.set(operationsQueueAtom, [])
})

const labelsOf = async (id: string) => {
  const { rows } = await db.query<Record<string, string | null>>(
    `SELECT label_de, label_en, label_fr, label_it
     FROM vector_layer_publications WHERE vector_layer_publication_id = $1`,
    [id],
  )
  return rows[0]
}

describe('createVectorLayerPublication', () => {
  it('pre-fills the label with the project and the layer, not the owner', async () => {
    const id = await createVectorLayerPublication({
      vectorLayerId: ids.ownedLayer,
    })
    expect(id).toBeTruthy()

    const labels = await labelsOf(id!)
    expect(labels).toEqual({
      label_de: 'apflora – Kontrollen',
      label_en: 'apflora – Checks',
      // French and Italian fall back to German
      label_fr: 'apflora – Kontrollen',
      label_it: 'apflora – Kontrollen',
    })

    // the queued insert carries the same labels as the row
    const ops = store
      .get(operationsQueueAtom)
      .filter((op) => op.table === 'vector_layer_publications')
    expect(ops).toHaveLength(1)
    expect(ops[0]!.draft).toMatchObject({ ...labels, vector_layer_id: ids.ownedLayer })
  })

  it('leaves the layer its label alone where the project has no name', async () => {
    const id = await createVectorLayerPublication({
      vectorLayerId: ids.unnamedLayer,
    })
    expect(await labelsOf(id!)).toEqual({
      label_de: 'Kontrollen',
      label_en: 'Kontrollen',
      label_fr: 'Kontrollen',
      label_it: 'Kontrollen',
    })
  })

  it('returns null for a layer that does not exist', async () => {
    expect(
      await createVectorLayerPublication({ vectorLayerId: ids.missingLayer }),
    ).toBeNull()
    expect(store.get(operationsQueueAtom)).toHaveLength(0)
  })
})
