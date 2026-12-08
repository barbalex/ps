import type { Transaction } from '@electric-sql/pglite'

import type { AgentDb } from './database.ts'
import { syncFieldViews } from './fieldViews.ts'
import type { Chosen, SubprojectView } from './protocol.ts'

/**
 * The working set: which of a project's subprojects the GIS is offered.
 *
 * The typed views are one per subproject — in apflora a species —, and a
 * topos manager whose roles reach six hundred of them had six hundred layers
 * in the GIS's browser, where they work with a list of their own. So the
 * companion's window lets them choose (src/renderer/SubprojectPicker.tsx), and
 * this writes the choice where the round reads it (fieldViews.ts):
 * ps_gis.reduced_projects and ps_gis.chosen_subprojects, and
 * ps_gis.in_working_set over both (sql/gis-schema.sql).
 *
 * A project is whole — every subproject offered, as every companion offered
 * them before 0.1.5 — until it is reduced. Nothing is downloaded less: the
 * rows stay synced, the views are fewer.
 */

/**
 * Whether the working set's tables are there. The one run over a directory
 * (localData.ts) applies no schema, and a directory an earlier companion made
 * has none — and a query that named a table that is not there would fail
 * whole, whatever a branch around it says: PostgreSQL resolves every name
 * when it parses. So it is asked first, and a query names them only then.
 */
export const hasWorkingSet = async (
  tx: Pick<Transaction, 'query'>,
): Promise<boolean> =>
  (
    await tx.query<{ there: boolean }>(
      `SELECT to_regclass('ps_gis.chosen_subprojects') IS NOT NULL AS there`,
    )
  ).rows[0]?.there === true

/**
 * A column for a query over public.projects p: how many of the project's
 * subprojects the GIS offers — null where the project is not reduced. Only
 * where the tables are there (hasWorkingSet); else the column is null, as it
 * is for every project that is whole.
 */
export const chosenOfProject = (tablesThere: boolean): string =>
  tablesThere ?
    `CASE WHEN EXISTS (SELECT 1 FROM ps_gis.reduced_projects r
             WHERE r.project_id = p.project_id)
      THEN (SELECT count(*)::int FROM public.subprojects s
        WHERE s.project_id = p.project_id
          AND ps_gis.in_working_set(s.project_id, s.subproject_id))
    END`
  : 'NULL::int'

/** refused where the local data has no such project: it may not have arrived yet */
const refuseUnknown = async (tx: Transaction, projectId: string) => {
  const { rows } = await tx.query(
    `SELECT 1 FROM public.projects WHERE project_id = $1::uuid`,
    [projectId],
  )
  if (rows.length === 0) {
    throw new Error(
      'the local data has no such project — it may not have arrived yet',
    )
  }
}

/**
 * A project's subprojects by name — each with how many places are its own (a
 * place of the second level counts for the subproject its parent lies in),
 * and whether the GIS offers it. The places are counted once, in one pass
 * over them: a count per subproject walked that table six hundred times.
 */
export const subprojectsOf = async (
  tx: Transaction,
  projectId: string,
): Promise<SubprojectView[]> => {
  await refuseUnknown(tx, projectId)
  const { rows } = await tx.query<SubprojectView>(
    `
    WITH carried AS MATERIALIZED (
      SELECT COALESCE(pl.subproject_id, parent.subproject_id) AS subproject_id,
        count(*)::int AS places
      FROM public.places pl
      LEFT JOIN public.places parent ON parent.place_id = pl.parent_id
      GROUP BY 1
    )
    SELECT s.subproject_id::text AS id,
      coalesce(nullif(s.name, ''), s.subproject_id::text) AS name,
      coalesce(c.places, 0) AS places,
      ps_gis.in_working_set(s.project_id, s.subproject_id) AS "inGis"
    FROM public.subprojects s
    LEFT JOIN carried c ON c.subproject_id = s.subproject_id
    WHERE s.project_id = $1::uuid
    ORDER BY name, s.subproject_id
  `,
    [projectId],
  )
  return rows
}

/** how many of a reduced project's subprojects the GIS offers */
const CHOSEN = `
  SELECT count(*)::int AS chosen FROM public.subprojects s
  WHERE s.project_id = $1::uuid
    AND ps_gis.in_working_set(s.project_id, s.subproject_id)
`

/**
 * Chooses a project's subprojects for the GIS — null: all of them, the
 * project whole again — and brings the layers in line, in the one
 * transaction: answered once the layers are as chosen, never "in a moment".
 *
 * An id the local data has not yet is kept, not refused: its subproject may
 * not have arrived. An id that is another project's subproject refuses the
 * choice. A list may be empty: the project offers none of its subprojects.
 */
export const chooseSubprojects = async (
  db: AgentDb,
  projectId: string,
  subprojectIds: string[] | null,
): Promise<Chosen> =>
  db.transaction(async (tx) => {
    await refuseUnknown(tx, projectId)
    if (subprojectIds === null) {
      await tx.query(
        `DELETE FROM ps_gis.chosen_subprojects WHERE project_id = $1::uuid`,
        [projectId],
      )
      await tx.query(
        `DELETE FROM ps_gis.reduced_projects WHERE project_id = $1::uuid`,
        [projectId],
      )
    } else {
      const ids = [...new Set(subprojectIds)]
      const { rows: others } = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.subprojects
          WHERE subproject_id = ANY($1::uuid[]) AND project_id IS DISTINCT FROM $2::uuid`,
        [ids, projectId],
      )
      if ((others[0]?.n ?? 0) > 0) {
        throw new Error(
          `${others[0]!.n} of the subprojects are not this project’s`,
        )
      }
      await tx.query(
        `INSERT INTO ps_gis.reduced_projects (project_id) VALUES ($1::uuid)
          ON CONFLICT DO NOTHING`,
        [projectId],
      )
      await tx.query(
        `DELETE FROM ps_gis.chosen_subprojects
          WHERE project_id = $1::uuid AND NOT (subproject_id = ANY($2::uuid[]))`,
        [projectId, ids],
      )
      if (ids.length > 0) {
        await tx.query(
          `INSERT INTO ps_gis.chosen_subprojects (project_id, subproject_id)
            SELECT $1::uuid, unnest($2::uuid[])
            ON CONFLICT DO NOTHING`,
          [projectId, ids],
        )
      }
    }
    // the layers as chosen now — in this transaction, so that the answer
    // says what came of it, and no round is waited for
    const change = await syncFieldViews(tx)
    const { rows: reduced } = await tx.query(
      `SELECT 1 FROM ps_gis.reduced_projects WHERE project_id = $1::uuid`,
      [projectId],
    )
    const chosen =
      reduced.length === 0 ?
        null
      : ((await tx.query<{ chosen: number }>(CHOSEN, [projectId])).rows[0]
          ?.chosen ?? 0)
    return {
      chosen,
      dropped: change.dropped.length,
      created: change.created.length,
    }
  })
