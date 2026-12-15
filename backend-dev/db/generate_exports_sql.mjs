#!/usr/bin/env node
// Regenerates backend/db/init/13_seedExports.sql from seed-data/exports.csv.
// Run from the project root: node backend/db/generate_exports_sql.mjs

import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..', '..')

const csvPath = join(projectRoot, 'seed-data', 'exports.csv')
const sqlPath = join(projectRoot, 'backend', 'db', 'init', '13_seedExports.sql')

const csv = readFileSync(csvPath, 'utf-8')

// RFC 4180-compliant CSV parser (handles quoted fields with embedded newlines)
function parseCSV(text, delimiter = ';') {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i += 2
      } else if (ch === '"') {
        inQuotes = false
        i++
      } else {
        field += ch
        i++
      }
    } else {
      if (ch === '"') {
        inQuotes = true
        i++
      } else if (ch === delimiter) {
        row.push(field)
        field = ''
        i++
      } else if (ch === '\r' && text[i + 1] === '\n') {
        row.push(field)
        rows.push(row)
        row = []
        field = ''
        i += 2
      } else if (ch === '\n') {
        row.push(field)
        rows.push(row)
        row = []
        field = ''
        i++
      } else {
        field += ch
        i++
      }
    }
  }
  if (row.length > 0 || field) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

const allRows = parseCSV(csv)
// skip header, skip empty trailing rows
const rows = allRows.slice(1).filter((r) => r[0]?.trim())

// Escape single quotes for SQL string literals
const esc = (s) => (s ?? '').trim().replaceAll("'", "''")

const bool = (s) => ((s ?? '').trim() === 'true' ? 'true' : 'false')

const valueLines = rows
  .map((cols) => {
    // name_de;name_en;name_fr;name_it;level;filter_by_year;base_table;sql;description
    const [
      name_de,
      name_en,
      name_fr,
      name_it,
      level,
      filter_by_year,
      base_table,
      sql_val,
      description,
    ] = cols

    if (!name_de?.trim()) return null

    const sqlLiteral = (sql_val ?? '').trim() ? `'${esc(sql_val)}'` : 'NULL'
    const levelLiteral = (level ?? '').trim() ? `'${esc(level)}'` : 'NULL'
    const descLiteral = (description ?? '').trim() ? `'${esc(description)}'` : 'NULL'
    const baseTableLiteral = (base_table ?? '').trim() ? `'${esc(base_table)}'` : 'NULL'

    return (
      `('${esc(name_de)}', '${esc(name_en)}', '${esc(name_fr)}', '${esc(name_it)}', ` +
      `${levelLiteral}, ${bool(filter_by_year)}, ${baseTableLiteral}, ${sqlLiteral}, ${descLiteral})`
    )
  })
  .filter(Boolean)
  .join(',\n')

const sql = `-- exports: general exports available to all projects
-- Generated from seed-data/exports.csv
-- Run \`node backend/db/generate_exports_sql.mjs\` from project root to regenerate after editing the CSV.
-- The installation's own, without an account. Under electric.syncing the
-- write-permission trigger stands back, so the file runs wherever it is applied.

BEGIN;
SET LOCAL electric.syncing TO 'true';

INSERT INTO exports (name_de, name_en, name_fr, name_it, level, filter_by_year, base_table, sql, description)
VALUES
${valueLines}
ON CONFLICT (name_de) DO UPDATE SET
  name_en        = EXCLUDED.name_en,
  name_fr        = EXCLUDED.name_fr,
  name_it        = EXCLUDED.name_it,
  level          = EXCLUDED.level,
  filter_by_year = EXCLUDED.filter_by_year,
  base_table     = EXCLUDED.base_table,
  description    = EXCLUDED.description;
  -- NOTE: sql is intentionally excluded from ON CONFLICT — it is user-edited and must not be overwritten by CSV regeneration.

COMMIT;
`

writeFileSync(sqlPath, sql, 'utf-8')
console.log(`Written ${rows.length} rows to ${sqlPath}`)
