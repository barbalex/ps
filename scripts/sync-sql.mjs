import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '..')

const sourceInitDir = path.join(repoRoot, 'backend', 'db', 'init')
const backendDevInitDir = path.join(repoRoot, 'backend-dev', 'db', 'init')
const sourceDbDir = path.join(repoRoot, 'backend', 'db')
const backendDevDbDir = path.join(repoRoot, 'backend-dev', 'db')
const frontendSqlDir = path.join(repoRoot, 'src', 'sql')
const sourceAuthDir = path.join(repoRoot, 'backend', 'auth')
const backendDevAuthDir = path.join(repoRoot, 'backend-dev', 'auth')
const frontendModulesDir = path.join(repoRoot, 'src', 'modules')
// the desktop companion (local-postgis-sync-proposal.md, §13) takes the same
// files as the browser and nothing by hand: the generated copies are its
// only link to the app
const companionSharedDir = path.join(repoRoot, 'companion', 'src', 'shared')
const companionSqlDir = path.join(companionSharedDir, 'sql')

// shared between the auth servers and the client: [source, [targets...]].
// shapeDefinitions: shape request authorization / shape subscriptions, for
// the browser and for the desktop companion;
// passwordPolicy: password rules / the client's own validation;
// microsoftIdentity: which e-mail a Microsoft sign-in vouches for (server only);
// rowFilterSql: table row filters → SQL for list views and for published
// OGC API – Features collections;
// oapifProperties: the property names of those collections;
// postgrestToken: the API token both auth servers sign
const sharedAuthMappings = [
  ['pdfThumbnails.mjs', [path.join(backendDevAuthDir, 'pdfThumbnails.mjs')]],
  [
    'microsoftIdentity.mjs',
    [path.join(backendDevAuthDir, 'microsoftIdentity.mjs')],
  ],
  ['postgrestToken.mjs', [path.join(backendDevAuthDir, 'postgrestToken.mjs')]],
  // the OGC API – Features service: server only, in both stacks
  ...['oapif.mjs', 'oapifCore.mjs', 'oapifCredentials.mjs'].map((name) => [
    name,
    [path.join(backendDevAuthDir, name)],
  ]),
  // the desktop companions' sign-in: server only, in both stacks
  ...['desktopSignIn.mjs', 'desktopSignInCore.mjs'].map((name) => [
    name,
    [path.join(backendDevAuthDir, name)],
  ]),
  [
    'shapeDefinitions.mjs',
    [
      path.join(backendDevAuthDir, 'shapeDefinitions.mjs'),
      path.join(frontendModulesDir, 'shapeDefinitions.mjs'),
      path.join(companionSharedDir, 'shapeDefinitions.mjs'),
    ],
  ],
  [
    'passwordPolicy.mjs',
    [
      path.join(backendDevAuthDir, 'passwordPolicy.mjs'),
      path.join(frontendModulesDir, 'passwordPolicy.mjs'),
    ],
  ],
  [
    'rowFilterSql.mjs',
    [
      path.join(backendDevAuthDir, 'rowFilterSql.mjs'),
      path.join(frontendModulesDir, 'rowFilterSql.mjs'),
    ],
  ],
  [
    'oapifProperties.mjs',
    [
      path.join(backendDevAuthDir, 'oapifProperties.mjs'),
      path.join(frontendModulesDir, 'oapifProperties.mjs'),
    ],
  ],
]

const frontendMappings = [
  ['01_immutableDate.sql', 'immutableDate.sql'],
  ['04_createTables.sql', 'createTables.sql'],
  ['04_projectArea.sql', 'projectArea.sql'],
  ['04_ownVectorLayers.sql', 'ownVectorLayers.sql'],
  ['04_numericFieldSettings.sql', 'numericFieldSettings.sql'],
  ['04_fieldFollowups.sql', 'fieldFollowups.sql'],
  ['04_fieldSortItems.sql', 'fieldSortItems.sql'],
  ['04_apfloraValueFields.sql', 'apfloraValueFields.sql'],
  ['07_triggers.sql', 'triggers.sql'],
  ['07b_placeRoleInheritance.sql', 'placeRoleInheritance.sql'],
  ['08_projectAreaLayer.sql', 'projectAreaLayer.sql'],
  ['08_mapProviders.sql', 'mapProviders.sql'],
  ['08_labelRecipes.sql', 'labelRecipes.sql'],
  ['08_rowOrder.sql', 'rowOrder.sql'],
  ['35_rowValidation.sql', 'rowValidation.sql'],
  ['11e_writeAccessHelpers.sql', 'writeAccessHelpers.sql'],
  [
    '08_syncIgnoreDuplicateInsertTriggers.sql',
    'syncIgnoreDuplicateInsertTriggers.sql',
  ],
]

const backendDbMappings = [
  ['generate_apflora_seed_sql.mjs', 'generate_apflora_seed_sql.mjs'],
  ['extract_apflora_example.mjs', 'extract_apflora_example.mjs'],
  ['apfloraRowOrder.mjs', 'apfloraRowOrder.mjs'],
  ['generate_apflora_example_sql.mjs', 'generate_apflora_example_sql.mjs'],
  ['generate_qcs_sql.mjs', 'generate_qcs_sql.mjs'],
  ['generate_exports_sql.mjs', 'generate_exports_sql.mjs'],
  ['test_history_tables.sql', 'test_history_tables.sql'],
  ['test_history_tables_smoke.sql', 'test_history_tables_smoke.sql'],
  [
    'test_history_tables_full_coverage.sql',
    'test_history_tables_full_coverage.sql',
  ],
]

const checkOnly = process.argv.includes('--check')

const copyFileIfNeeded = async (fromPath, toPath) => {
  const [fromContent, toContent] = await Promise.all([
    fs.readFile(fromPath, 'utf8'),
    fs.readFile(toPath, 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    }),
  ])

  if (toContent === fromContent) {
    return { changed: false, target: toPath }
  }

  if (!checkOnly) {
    await fs.mkdir(path.dirname(toPath), { recursive: true })
    await fs.writeFile(toPath, fromContent)
  }

  return { changed: true, target: toPath }
}

const syncDirectory = async (fromDir, toDir) => {
  const entries = await fs.readdir(fromDir, { withFileTypes: true })
  const results = []

  for (const entry of entries) {
    const fromPath = path.join(fromDir, entry.name)
    const toPath = path.join(toDir, entry.name)

    if (entry.isDirectory()) {
      results.push(...(await syncDirectory(fromPath, toPath)))
      continue
    }

    results.push(await copyFileIfNeeded(fromPath, toPath))
  }

  return results
}

const syncFrontendFiles = async () => {
  const results = []

  for (const [sourceName, targetName] of frontendMappings) {
    const fromPath = path.join(sourceInitDir, sourceName)
    const toPath = path.join(frontendSqlDir, targetName)
    results.push(await copyFileIfNeeded(fromPath, toPath))
  }

  return results
}

// the companion's database is set up with the SQL the browser database runs:
// the whole of src/sql, the mirrored files and the client-only ones alike
const syncCompanionSql = async () =>
  syncDirectory(frontendSqlDir, companionSqlDir)

// the sync modules the companion shares with the browser. A file may be
// listed here only when it imports nothing but shared files and types —
// tests/companionParity.test.ts holds that rule
const companionModuleMappings = [
  ['syncShapes.ts', 'syncShapes.ts'],
  ['syncStages.ts', 'syncStages.ts'],
  ['syncRefetch.ts', 'syncRefetch.ts'],
  ['syncMoveOuts.ts', 'syncMoveOuts.ts'],
  ['mapColumns.ts', 'mapColumns.ts'],
]

const syncCompanionModules = async () => {
  const results = []

  for (const [sourceName, targetName] of companionModuleMappings) {
    const fromPath = path.join(frontendModulesDir, sourceName)
    const toPath = path.join(companionSharedDir, targetName)
    results.push(await copyFileIfNeeded(fromPath, toPath))
  }

  return results
}

const syncBackendDbFiles = async () => {
  const results = []

  for (const [sourceName, targetName] of backendDbMappings) {
    const fromPath = path.join(sourceDbDir, sourceName)
    const toPath = path.join(backendDevDbDir, targetName)
    results.push(await copyFileIfNeeded(fromPath, toPath))
  }

  return results
}

const syncSharedAuthFiles = async () => {
  const results = []

  for (const [sourceName, targets] of sharedAuthMappings) {
    const fromPath = path.join(sourceAuthDir, sourceName)
    for (const toPath of targets) {
      results.push(await copyFileIfNeeded(fromPath, toPath))
    }
  }

  return results
}

const main = async () => {
  const results = [
    ...(await syncDirectory(sourceInitDir, backendDevInitDir)),
    ...(await syncBackendDbFiles()),
    ...(await syncFrontendFiles()),
    ...(await syncSharedAuthFiles()),
    ...(await syncCompanionSql()),
    ...(await syncCompanionModules()),
  ]

  const changed = results.filter((result) => result.changed)

  if (checkOnly) {
    if (changed.length > 0) {
      console.error('SQL files are out of sync:')
      for (const result of changed) {
        console.error(`- ${path.relative(repoRoot, result.target)}`)
      }
      process.exitCode = 1
      return
    }

    console.log('SQL files are in sync.')
    return
  }

  if (changed.length === 0) {
    console.log('SQL files already in sync.')
    return
  }

  console.log('Synced SQL files:')
  for (const result of changed) {
    console.log(`- ${path.relative(repoRoot, result.target)}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
