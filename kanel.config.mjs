import 'dotenv/config'
import { makePgTsGenerator } from 'kanel'

const databaseUrl = process.env.KANEL_DATABASE_URL || process.env.DATABASE_URL

if (!databaseUrl) {
  throw new Error(
    'Missing database URL. Set KANEL_DATABASE_URL (preferred) or DATABASE_URL.',
  )
}

/** @type {import("kanel").Config} */
const config = {
  connection: databaseUrl,
  // schema oapif is the OGC API – Features service's own: its credentials
  // never reach a client
  filter: (pgType) =>
    pgType.kind !== 'foreignTable' && pgType.schemaName !== 'oapif',
  outputPath: './src/models',
  preDeleteOutputFolder: true,
  typescriptConfig: {
    tsModuleFormat: 'esm',
  },
  generators: [makePgTsGenerator()],
}

export default config
