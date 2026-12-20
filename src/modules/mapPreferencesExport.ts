import type { PGlite } from '@electric-sql/pglite'
import type { PostgrestClient } from '@supabase/postgrest-js'

import { templateState, type ProjectMapView } from './projectMapTemplate.ts'
import { describe, isObject, validator, type Validator } from './validator.ts'

export type ExportedMapPreferences = {
  projectId: string
  current: ProjectMapView | null
  initial: ProjectMapView | null
  membership: string | null
}

// a plain validator instead of an arktype schema (projectMapTemplate.ts)
const statesByProject: Validator<Record<string, unknown>> = validator(
  (value) =>
    isObject(value) ? null : `must be an object (was ${describe(value)})`,
)

export const readMapPreferencesForExport = async (
  client: PostgrestClient | null,
  userId: string,
  projectIds: string[],
): Promise<ExportedMapPreferences[]> => {
  if (!projectIds.length) return []
  if (!client) throw new Error('PostgREST is not ready')
  const { requirePostgrestToken } = await import('./fetchPostgrestToken.ts')
  const token = await requirePostgrestToken(userId)
  const { data, error } = await client
    .rpc('project_map_preferences_for_export', {
      p_project_ids: projectIds,
    })
    .setHeader('Authorization', `Bearer ${token}`)
  if (error) throw new Error(error.message)

  const states = statesByProject.assert(data)
  return projectIds.map((projectId) => {
    const state = templateState.assert(states[projectId])
    if (state.initial && !state.membership) {
      throw new Error(
        `Map preferences for project ${projectId} have no membership id`,
      )
    }
    return { projectId, ...state }
  })
}

export const readOwnedMapPreferencesForExport = async (
  db: Pick<PGlite, 'query'>,
  client: PostgrestClient,
  userId: string,
) => {
  const { rows } = await db.query<{ project_id: string }>(
    `SELECT p.project_id
     FROM projects p
     JOIN accounts a USING (account_id)
     WHERE a.user_id = $1
     ORDER BY p.project_id`,
    [userId],
  )
  return readMapPreferencesForExport(
    client,
    userId,
    rows.map(({ project_id }) => project_id),
  )
}

const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`

export const mapPreferencesInsertStatements = (
  preferences: ExportedMapPreferences[],
) =>
  preferences.flatMap(({ projectId, current, initial, membership }) => {
    const statements: string[] = []
    if (current) {
      statements.push(
        `INSERT INTO map_preferences.templates (project_id, view) VALUES (${sqlString(projectId)}, ${sqlString(JSON.stringify(current))}::jsonb) ON CONFLICT (project_id) DO UPDATE SET view = EXCLUDED.view;\n`,
      )
    }
    if (initial && membership) {
      statements.push(
        `INSERT INTO map_preferences.starting_views (project_user_id, project_id, view) VALUES (${sqlString(membership)}, ${sqlString(projectId)}, ${sqlString(JSON.stringify(initial))}::jsonb) ON CONFLICT (project_user_id) DO UPDATE SET project_id = EXCLUDED.project_id, view = EXCLUDED.view;\n`,
      )
    }
    return statements
  })

export const mapPreferencesSchema = `
CREATE SCHEMA IF NOT EXISTS map_preferences;
CREATE TABLE IF NOT EXISTS map_preferences.templates (
  project_id uuid PRIMARY KEY REFERENCES public.projects ON DELETE CASCADE,
  view jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS map_preferences.starting_views (
  project_user_id uuid PRIMARY KEY REFERENCES public.project_users ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects ON DELETE CASCADE,
  view jsonb NOT NULL
);
`
