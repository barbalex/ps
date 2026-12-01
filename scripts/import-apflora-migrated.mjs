#!/usr/bin/env node
// Seeds the private apflora_migrated project into the running dev database
// (docker container ps_db). Nothing outside the project is touched.
//
//   node scripts/import-apflora-migrated.mjs            — apply (or re-apply)
//   node scripts/import-apflora-migrated.mjs --remove   — delete the project
//
// What it does:
// 1. generates seed-data/apflora/apf2-migrated.sql from the three-species
//    apf2 extract — or the one APF2_JSON names (backend/db/
//    generate_apflora_example_sql.mjs, target "migrated"). Unpublished data:
//    the file is gitignored and never goes into an init directory
// 2. applies it inside the ps_db container in one transaction. The seed
//    creates the project under the account of APF2_OWNER_EMAIL (the owner of
//    the seeded demo account by default) with apf2's ids as they are, its
//    own taxonomy, the charts and the report design of the example project,
//    and the owner's roles. The dev login hands out 'own' on every project
//    anyway — this is the project to test with real data in
// 3. recreates the electric container (scripts/recreate-electric.mjs)
//
// Re-applying resets every species the seed contains to the apf2 data as far
// as the seed replaces rows: actions, subproject reports, goals,
// observations and the historized versions are deleted and re-created.
// Places, checks, check taxa, check and action reports, charts, fields and
// the report design are left alone. To add species, generate the seed
// for the new species only (APF2_JSON).
//
// Never run it against production: production takes the generated file by
// hand (CLAUDE.md, "apflora species on the public backend").

import { spawnSync } from 'child_process'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { recreateElectric } from './recreate-electric.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..')

const CONTAINER = process.env.PS_DB_CONTAINER ?? 'ps_db'
const PROJECT_ID = '0195a101-0000-7000-8000-000000000101'
// the owner of the seeded demo account (10_seedGeneralTestData.sql), the
// same on every database built from the init scripts
const OWNER_EMAIL = process.env.APF2_OWNER_EMAIL ?? 'alex.barbalex@gmail.com'
// the three-species extract; APF2_JSON names another one (apf2-all.json for
// every species), which then has to exist — only the default is extracted
const DEFAULT_JSON = join(projectRoot, 'seed-data', 'apflora', 'apf2-example.json')
const jsonPath = process.env.APF2_JSON ?? DEFAULT_JSON
const seedPath = join(projectRoot, 'seed-data', 'apflora', 'apf2-migrated.sql')

const run = (command, args, env = {}) => {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (result.status !== 0) {
    console.error(`Failed: ${command} ${args.join(' ')}`)
    process.exit(result.status ?? 1)
  }
}

const queryInDb = (sql, stopOnError = false) => {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      CONTAINER,
      'psql',
      '-U',
      'postgres',
      '-d',
      'ps',
      '-tA',
      ...(stopOnError ? ['-v', 'ON_ERROR_STOP=1'] : []),
      '-c',
      sql,
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
  if (result.status !== 0) {
    console.error(`Query failed: ${sql}\n${result.stderr}`)
    process.exit(1)
  }
  return result.stdout.trim()
}

const projectExists = () =>
  queryInDb(
    `SELECT count(*) FROM projects WHERE project_id = '${PROJECT_ID}'`,
  ) === '1'

if (process.argv.includes('--remove')) {
  console.log('Removing apflora_migrated ...')
  if (projectExists()) {
    queryInDb(
      `BEGIN;
SET LOCAL electric.syncing TO 'true';
CREATE TEMP TABLE zc_migrated_subprojects ON COMMIT DROP AS
  SELECT subproject_id FROM subprojects WHERE project_id = '${PROJECT_ID}';
-- cascades the project's rows in every other table
DELETE FROM projects WHERE project_id = '${PROJECT_ID}';
-- the history tables keep no foreign keys, and deleting the live rows made
-- the versioning trigger archive a last version of every place and subproject
DELETE FROM subprojects_history WHERE project_id = '${PROJECT_ID}';
DELETE FROM places_history WHERE subproject_id IN (SELECT subproject_id FROM zc_migrated_subprojects);
-- nothing of it may stay behind
DO $$ DECLARE remaining integer; BEGIN
  SELECT count(*) INTO remaining FROM places_history WHERE subproject_id IN (SELECT subproject_id FROM zc_migrated_subprojects);
  SELECT remaining + count(*) INTO remaining FROM subprojects_history WHERE project_id = '${PROJECT_ID}';
  IF remaining <> 0 THEN RAISE EXCEPTION 'apflora_migrated: % history rows left', remaining; END IF;
END $$;
COMMIT;`,
      true,
    )
  }
  console.log(projectExists() ? 'Still there — check manually' : 'Gone')
  recreateElectric()
  process.exit(0)
}

console.log('Seeding apflora_migrated ...')

// 1. the extract: the three species by default (extracted here if missing);
//    APF2_JSON names another one — apf2-all.json for every species, e.g.
if (!existsSync(jsonPath)) {
  if (jsonPath !== DEFAULT_JSON) {
    console.error(`APF2_JSON points to a missing file: ${jsonPath}`)
    process.exit(1)
  }
  console.log(
    'Extracting the apf2 dump (scope: example) — this can take a while ...',
  )
  run('node', ['backend/db/extract_apflora_example.mjs'], {
    APF2_SCOPE: 'example',
    APF2_OUT: jsonPath,
  })
  if (!existsSync(jsonPath)) {
    console.error(`Extraction did not produce ${jsonPath}`)
    process.exit(1)
  }
}

// 2. the seed
console.log(`Generating ${seedPath} ...`)
run('node', ['backend/db/generate_apflora_example_sql.mjs'], {
  APF2_PROJECT: 'migrated',
  APF2_JSON: jsonPath,
  APF2_OWNER_EMAIL: OWNER_EMAIL,
})

// 3. apply it. The file is copied into the container at /var/tmp (/tmp is a
// tmpfs mount where docker cp does not stick); it brings its own transaction
console.log('Applying the seed ...')
const copied = spawnSync(
  'docker',
  ['cp', seedPath, `${CONTAINER}:/var/tmp/apf2-migrated.sql`],
  { stdio: 'inherit' },
)
if (copied.status !== 0) {
  console.error(
    `Failed to copy the seed into ${CONTAINER} (is the dev backend running?)`,
  )
  process.exit(copied.status ?? 1)
}
run('docker', [
  'exec',
  '-i',
  CONTAINER,
  'psql',
  '-U',
  'postgres',
  '-d',
  'ps',
  '-v',
  'ON_ERROR_STOP=1',
  '-q',
  '-f',
  '/var/tmp/apf2-migrated.sql',
])

// 4. report what landed in the database
const subprojects = `SELECT subproject_id FROM subprojects WHERE project_id = '${PROJECT_ID}'`
const inSubprojects = (column) => `${column} IN (${subprojects})`
console.log('\nDone:')
console.log(
  queryInDb(`
  SELECT 'subprojects: ' || count(*) FROM subprojects WHERE project_id = '${PROJECT_ID}'
  UNION ALL SELECT 'places: ' || count(*) FROM places WHERE ${inSubprojects('subproject_id')}
  UNION ALL SELECT 'places_history: ' || count(*) FROM places_history WHERE ${inSubprojects('subproject_id')}
  UNION ALL SELECT 'checks: ' || count(*) FROM checks c JOIN places p USING (place_id) WHERE ${inSubprojects('p.subproject_id')}
  UNION ALL SELECT 'actions: ' || count(*) FROM actions a JOIN places p USING (place_id) WHERE ${inSubprojects('p.subproject_id')}
  UNION ALL SELECT 'observations: ' || count(*) FROM observations o JOIN observation_imports oi USING (observation_import_id) WHERE ${inSubprojects('oi.subproject_id')}
  UNION ALL SELECT 'charts: ' || count(*) FROM charts WHERE project_id = '${PROJECT_ID}'
  UNION ALL SELECT 'report designs: ' || count(*) FROM subproject_report_designs WHERE project_id = '${PROJECT_ID}'
  UNION ALL SELECT 'project roles: ' || count(*) FROM project_roles WHERE project_id = '${PROJECT_ID}'
  UNION ALL SELECT 'place roles: ' || count(*) FROM place_roles pr JOIN places p USING (place_id) WHERE ${inSubprojects('p.subproject_id')}
`),
)

// 5. flush Electric's shape store (scripts/recreate-electric.mjs)
recreateElectric()
