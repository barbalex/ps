#!/usr/bin/env node
// Regenerates the apflora seed for one of two projects (APF2_PROJECT, see
// TARGETS):
//   example   backend/db/init/11b_seedApfloraExampleData.sql — the public
//             test species, Abies alba alone, for the project the preview
//             login designs
//   migrated  a private seed outside the init directories — the species the
//             owner tests with, in the project only they are a member of
// Run from the project root: npm run apflora:generate (example) resp.
// npm run apflora:import:migrated (dev stack; for production see CLAUDE.md,
// "apflora species on the public backend").
//
// Maps apf2 (apflora.ch) example data to ps:
//   ap (per species)     -> subprojects
//   pop                  -> places level 1 (Populationen)
//   tpop                 -> places level 2 (Teil-Populationen)
//   tpopkontr (EK + Ausgangszustand) -> checks, apf2 columns -> checks.data (fields)
//   tpopkontrzaehl       -> check_taxa (taxon resolved via DB-TAXREF (2017) taxa)
//   tpopmassn            -> actions, apf2 columns -> actions.data (fields)
//   beob                 -> observations, one observation_import per art and
//                           quelle; geometry from apf2's geom_point (the
//                           sources' data carries no extractable coordinates).
//                           Absenzen (apf2 beob.absenz) set the absence column
// Taxa are NOT imported: 11a_seedApfloraTaxonomies.sql already seeds
// DB-TAXREF (2017); this file links into it by id_in_source (taxid).
//
// apf2-sourced rows keep apf2's own uuidv7 ids verbatim in the migrated
// project (subprojects, places, checks, check_taxa, actions, goals,
// *_reports, observations, subproject_taxa): that project is where the real
// migration lands one day, and its ids must stay apf2's. The example project
// derives its row ids from apf2's instead — a species lives in both projects
// and primary keys are global, and its ids may change. ps-only constructs
// (project, place levels, table views, lists, units, fields,
// observation_imports — apf2 has no import entity) use deterministic
// md5-derived uuidv7-shaped ids from a namespace per project. Regenerating
// produces stable ids either way; the seed is idempotent (ON CONFLICT DO
// NOTHING) and assert-guarded.

import { createHash } from 'crypto'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join, relative, resolve, sep } from 'path'

import { apfloraRowOrder } from './apfloraRowOrder.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..', '..')

// The two apflora projects (CLAUDE.md, "apflora species on the public
// backend"). 'example' is the project 11a creates and the preview login
// designs; it holds the public test species, Abies alba alone, on every
// stack, and its row ids are derived from apf2's (rekey). 'migrated' is the
// owner's: nobody else is a member, so its seed is private (never committed,
// never in an init directory) and always runs against a live stack. It keeps
// apf2's ids. Each has its extract: the Abies-only one for the example
// project, the three-species one for the private (APF2_JSON overrides)
const TARGETS = {
  example: {
    id: '0195a101-0000-7000-8000-000000000001',
    name: 'apflora_example',
    namespace: 'apflora-example',
    placeLevelIds: ['0195a101-0000-7000-8000-000000000002', '0195a101-0000-7000-8000-000000000003'],
    jsonPath: join(projectRoot, 'seed-data', 'apflora', 'apf2-abies.json'),
    sqlPath: join(projectRoot, 'backend', 'db', 'init', '11b_seedApfloraExampleData.sql'),
    rekey: true,
  },
  migrated: {
    id: '0195a101-0000-7000-8000-000000000101',
    name: 'apflora_migrated',
    namespace: 'apflora-migrated',
    placeLevelIds: ['0195a101-0000-7000-8000-000000000102', '0195a101-0000-7000-8000-000000000103'],
    jsonPath: join(projectRoot, 'seed-data', 'apflora', 'apf2-example.json'),
    sqlPath: join(projectRoot, 'seed-data', 'apflora', 'apf2-migrated.sql'),
    private: true,
  },
}

// APF2_JSON / APF2_SQL override input and output; APF2_APPLY_LATER=1 emits
// `SET LOCAL electric.syncing` so the SQL can run against a database where
// the write-permission and sync-ignore triggers already exist (psql into a
// running stack instead of a fresh docker init)
const targetName = process.env.APF2_PROJECT ?? 'example'
const target = TARGETS[targetName]
if (!target) {
  throw new Error(`APF2_PROJECT: unknown target ${targetName} (example | migrated)`)
}
const jsonPath = process.env.APF2_JSON ?? target.jsonPath
// numbered to run after 11a_seedApfloraTaxonomies.sql (which provides the
// DB-TAXREF taxa) and before 12_writePermissionTriggers.sql (which would
// reject these inserts without a JWT session)
const sqlPath = resolve(process.env.APF2_SQL ?? target.sqlPath)
// a private seed only ever meets a live stack
const applyLater = process.env.APF2_APPLY_LATER === '1' || !!target.private
const configurationOnly = process.env.APF2_CONFIGURATION_ONLY === '1'
if (configurationOnly && !target.private) {
  throw new Error('APF2_CONFIGURATION_ONLY requires APF2_PROJECT=migrated')
}
if (configurationOnly && !process.env.APF2_SQL) {
  throw new Error('APF2_CONFIGURATION_ONLY requires a separate APF2_SQL output path')
}

// the owner of a private project: its account owns the project and holds
// 'own'. Resolved when the seed runs — account ids differ per database
const ownerEmail = (process.env.APF2_OWNER_EMAIL ?? '').trim().toLowerCase()
if (target.private) {
  // init directories end up in the public image and in the dev mirror
  const initDirs = ['backend', 'backend-dev'].map((dir) => join(projectRoot, dir, 'db', 'init') + sep)
  if (initDirs.some((dir) => sqlPath.startsWith(dir))) {
    throw new Error('A private seed never goes into an init directory — pass APF2_SQL outside backend*/db/init')
  }
  if (!ownerEmail) {
    throw new Error('APF2_OWNER_EMAIL is required for a private project (the account that owns it)')
  }
}

const PROJECT_ID = target.id
const EXAMPLE_PROJECT_ID = TARGETS.example.id
const PLACE_LEVEL_1_ID = target.placeLevelIds[0]
const PLACE_LEVEL_2_ID = target.placeLevelIds[1]
const TAXONOMY_NAME = 'DB-TAXREF (2017)'

// demo account from 10_seedGeneralTestData.sql: it owns the example project,
// and the projects insert owner trigger grants it the 'own' role
const ACCOUNT_ID = '018cf958-27e2-7000-90d3-59f024d467be'

// field_type / widget_type ids from 10_seedGeneralTestData.sql
const FIELD_TYPE = {
  text: '018ca19e-7a23-7bf4-8523-ff41e3b60807',
  boolean: '018ca19f-2923-7ae5-9ae6-a5c81ab65042',
  integer: '018ca19f-3ec9-7dab-b77a-bb20ea7d188b',
  decimal: '018ca19f-51ef-7c43-bc3f-e87e259b742b',
}
const WIDGET = {
  text: '018ca1a0-f187-7fdf-955b-4eaadaa92553',
  textarea: '018ca1a1-0868-7f1e-80aa-119fa3932538',
  jesNo: '018ca1a1-f095-7fa2-8935-3abe52ee718d',
  optionsFew: '018ca1a1-9ea1-77a0-a89e-e7dfa92e2cfe',
  optionsMany: '018ca1a1-c94b-7d29-b21c-42053ade0411',
}

const data = JSON.parse(readFileSync(jsonPath, 'utf8'))
for (const key of [
  'typ', 'entwicklung', 'idbiotuebereinst', 'einheit', 'methode',
  'massnTyp', 'massnErfbeurt', 'apErfkrit', 'apErfbeurtkrit',
  'ekAbrechnungstyp', 'zielTyp', 'popStatus', 'apberRelevantGrund',
  'apBearbstand', 'apUmsetzung',
]) {
  if (!Array.isArray(data.werte?.[key]) ||
      data.werte[key].some((entry) => !Object.hasOwn(entry, 'historic'))) {
    throw new Error(`The apf2 extract is missing ${key} or its historic flags. Re-extract the source dump before generating the seed.`)
  }
}
if (process.env.APF2_PUBLIC_PREVIEW === '1') {
  if (target.private) {
    throw new Error('Public preview and a private project exclude each other')
  }
  const [art] = data.arts
  if (data.arts.length !== 1 || art.ap.id !== '017d3472-d75d-735d-8197-b6db29e70db3' ||
      art.taxonomie.artname !== 'Abies alba Mill.' || !process.env.APF2_SQL) {
    throw new Error('Public preview requires a separately extracted Abies alba fixture and explicit output path')
  }
  // The test species' report examples include prose copied from real reports.
  art.ap.berichte = art.ap.berichte.map(({ id, jahr }) => ({ id, jahr }))
  art.ap.erfkrit = []
}

// deterministic uuidv7-shaped id from a namespace per project;
// version/variant nibbles forced to 7/8
const idIn = (namespace) => (kind, key) => {
  const h = createHash('md5')
    .update(`${namespace}:${kind}:${key}`)
    .digest('hex')
  const u = `${h.slice(0, 12)}7${h.slice(13, 16)}8${h.slice(17, 32)}`
  return `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20, 32)}`
}
const derivedId = idIn(target.namespace)
const derivedIdInExample = idIn(TARGETS.example.namespace)

// table views: the apflora checks are presented as Feld-Kontrollen and
// Freiwilligen-Kontrollen, filtered on the typ field of the data jsonb
const tableViewDefs = [
  {
    key: 'feld-kontrollen',
    deSingular: 'Feld-Kontrolle',
    dePlural: 'Feld-Kontrollen',
    enSingular: 'field check',
    enPlural: 'field checks',
    frSingular: 'contrôle de terrain',
    frPlural: 'contrôles de terrain',
    itSingular: 'controllo sul terreno',
    itPlural: 'controlli sul terreno',
    filter: { 'data.typ': { $ne: 'Freiwilligen-Kontrolle' } },
    labelBy: ['typ'],
    sort: 1,
  },
  {
    key: 'freiwilligen-kontrollen',
    deSingular: 'Freiwilligen-Kontrolle',
    dePlural: 'Freiwilligen-Kontrollen',
    enSingular: 'volunteer check',
    enPlural: 'volunteer checks',
    frSingular: 'contrôle bénévole',
    frPlural: 'contrôles bénévoles',
    itSingular: 'controllo volontario',
    itPlural: 'controlli volontari',
    filter: { 'data.typ': { $eq: 'Freiwilligen-Kontrolle' } },
    labelBy: [],
    sort: 2,
  },
]
// salt stays 'filtered_view': the ids exist in seeded databases and
// place_levels.table_views references them by id
const tableViewId = (key) => derivedId('filtered_view', key)
const tableViewsMap = () =>
  Object.fromEntries(tableViewDefs.map((v) => [tableViewId(v.key), true]))

const q = (s) => `'${String(s).replaceAll("'", "''")}'`
const numOrNull = (n) => (n === null || n === undefined ? 'null' : String(n))
const qOrNull = (s) => (s === null || s === undefined ? 'null' : q(s))
const boolOrNull = (b) =>
  b === null || b === undefined ? 'null' : b ? 'true' : 'false'
const intOrNull = (n) => (n === null || n === undefined ? 'null' : String(parseInt(n, 10)))
const jsonbOrNull = (obj) =>
  obj === null || Object.keys(obj).length === 0
    ? 'null'
    : `'${JSON.stringify(obj).replaceAll("'", "''")}'::jsonb`
const geomOrNull = (point) =>
  point
    ? `ST_GeomFromGeoJSON('${JSON.stringify({
        type: 'GeometryCollection',
        geometries: [point],
      })}')`
    : 'null'

const werteText = (liste, code) => {
  if (code === null || code === undefined) return null
  const entry = data.werte[liste].find((w) => parseInt(w.code, 10) === code)
  return entry ? entry.text : null
}

// minimal quoted-CSV parser (same format as generate_apflora_seed_sql.mjs)
const parseCsv = (text, delimiter = ';') => {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') inQuotes = false
      else field += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') field += ch
  }
  if (row.length || field) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// taxa of taxonomies that 11a does not seed (SISF 2005 stoneworts etc.),
// read from the matching csv and reduced to the taxids the arts reference
const EXTRA_TAXONOMY_CSVS = {
  'SISF (2005)': 'sisf2005.csv',
}
const extraTaxaByTaxonomy = new Map()
for (const art of data.arts) {
  const taxonomyName = art.taxonomie.taxonomie_name
  if (!taxonomyName || taxonomyName === TAXONOMY_NAME) continue
  const csvFile = EXTRA_TAXONOMY_CSVS[taxonomyName]
  if (!csvFile) throw new Error(`No csv source for taxonomy ${taxonomyName}`)
  const byTaxid = extraTaxaByTaxonomy.get(taxonomyName) ?? new Map()
  if (!byTaxid.size) {
    const csvPath = join(projectRoot, 'seed-data', 'apflora', csvFile)
    if (!existsSync(csvPath)) throw new Error(`Missing csv for ${taxonomyName}: ${csvPath}`)
    const [header, ...rows] = parseCsv(readFileSync(csvPath, 'utf8'))
    const nameIndex = header.indexOf('name')
    const idIndex = header.indexOf('id_in_source')
    for (const row of rows) byTaxid.set(row[idIndex], row[nameIndex])
  }
  if (!byTaxid.has(String(art.taxonomie.taxid))) {
    throw new Error(
      `taxid ${art.taxonomie.taxid} of ${art.taxonomie.artname} not in ${csvFile}`,
    )
  }
  extraTaxaByTaxonomy.set(taxonomyName, byTaxid)
}

const adressName = (id) => {
  const a = data.adressen.find((x) => x.id === id)
  return a ? a.name : null
}

// ---- lists (options for fields) -----------------------------------------
// [list key, name, werte source, allowed codes (null = all, sorted by werte.sort)]
const listDefs = [
  ['kontrolltyp', 'Kontrolltyp', 'typ', ['Ausgangszustand', 'Kontrolle', 'Freiwilligen-Kontrolle']],
  ['entwicklung', 'Entwicklung', 'entwicklung', null],
  ['popstatus', 'Populationsstatus', 'popStatus', null],
  ['idbiotuebereinst', 'Übereinstimmung mit Idealbiotop', 'idbiotuebereinst', null],
  ['apbearbstand', 'Bearbeitungsstand', 'apBearbstand', null],
  ['apumsetzung', 'Umsetzung', 'apUmsetzung', null],
  ['apbergrund', 'AP-Bericht relevant: Grund', 'apberRelevantGrund', null],
  ['massntyp', 'Massnahmen: Typ', 'massnTyp', null],
  ['massnerfbeurt', 'Massnahmen: Erfolgsbeurteilung', 'massnErfbeurt', null],
  ['zaehleinheit', 'Zaehleinheit', 'einheit', null],
  ['methode', 'Zählmethode', 'methode', null],
  ['zieltyp', 'Zieltyp', 'zielTyp', null],
  ['erfkrit', 'Erfolgskriterien', 'apErfkrit', null],
  ['erfbeurtkrit', 'Erfolgsbeurteilungskriterien', 'apErfbeurtkrit', null],
  ['abrechnungstyp', 'EK-Abrechnungstyp', 'ekAbrechnungstyp', null],
]
const listId = (key) => derivedId('list', key)
const listValueId = (key, value) => derivedId('list_value', `${key}:${value}`)
const addedListKeys = new Set(['methode', 'zieltyp', 'erfkrit', 'erfbeurtkrit', 'abrechnungstyp'])
const listsToInsert = configurationOnly
  ? listDefs.filter(([key]) => addedListKeys.has(key))
  : listDefs

// ---- units (from zaehl einheiten actually used) --------------------------
const einheitCounts = new Map()
const usedEinheiten = new Set()
for (const art of data.arts) {
  for (const pop of art.pops) {
    for (const tpop of pop.tpops) {
      for (const kontr of tpop.kontrollen) {
        for (const z of kontr.zaehl) {
          if (z.einheit == null) continue
          usedEinheiten.add(z.einheit)
          if (z.anzahl == null) continue
          einheitCounts.set(z.einheit, (einheitCounts.get(z.einheit) ?? 0) + 1)
        }
      }
    }
  }
}
const unitId = (einheit) => derivedId('unit', `einheit:${einheit}`)
const defaultUnitEinheit = [...einheitCounts.entries()].sort(
  (a, b) => b[1] - a[1],
)[0]?.[0]

// ---- charts and report design of the example project (11c, 11d) ----------
// A private project gets them too: the same statements with this project's
// ids, minus the statements that replace — this seed is re-run to add
// species and must not undo the owner's edits. Every id literal in the two
// files has to be accounted for: one that is neither the example project, a
// global type/widget, an example unit nor in COMPANION_IDS fails the
// generator until it is mapped here on purpose
const COMPANION_FILES = ['11c_seedApfloraCharts.sql', '11d_seedApfloraReport.sql']
// the hand-written ids of the two files: charts, chart subjects, report
// fields, the report design
const COMPANION_IDS = [
  'a1000000-0000-4000-8000-000000000001',
  'a2000000-0000-4000-8000-000000000002',
  'a3000000-0000-4000-8000-000000000003',
  'b1000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-000000000002',
  'b3000000-0000-4000-8000-000000000003',
  'b4000000-0000-4000-8000-000000000004',
  ...['f011', 'f012', 'f002', 'f013', 'f014', 'f004', 'f015', 'f016', 'f017', 'f018', 'f019', 'f01a'].map(
    (n) => `c1000000-0000-4000-8000-00000000${n}`,
  ),
  'c1000000-0000-4000-8000-00000000f101',
  'c3000000-0000-4000-8000-00000000d001',
]
// the statements of 11c/11d that re-create what they seed
const REPLACE_ONLY = [
  /DELETE FROM fields\s+WHERE project_id = '0195a101-0000-7000-8000-000000000001'\s+AND table_name = 'subproject_reports';/g,
  /DELETE FROM subproject_report_designs\s+WHERE project_id = '0195a101-0000-7000-8000-000000000001';/g,
]
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
// units the chart subjects name, even where the seeded species do not count
// in them (the unit's row must exist for the subjects' foreign key)
const companionUnitCodes = new Set()
const companionSql = (() => {
  if (!target.private) return null
  const globalIds = new Set([...Object.values(FIELD_TYPE), ...Object.values(WIDGET)])
  const exampleUnitCodes = new Map(
    data.werte.einheit.map((w) => [derivedIdInExample('unit', `einheit:${w.code}`), parseInt(w.code, 10)]),
  )
  const mapId = (file, id) => {
    if (id === EXAMPLE_PROJECT_ID) return PROJECT_ID
    if (globalIds.has(id)) return id
    const unitCode = exampleUnitCodes.get(id)
    if (unitCode !== undefined) {
      companionUnitCodes.add(unitCode)
      return unitId(unitCode)
    }
    if (!COMPANION_IDS.includes(id)) {
      throw new Error(`${file}: unmapped id ${id} — map it in the generator before generating a private seed`)
    }
    return derivedId('companion', id)
  }
  const files = COMPANION_FILES.map((file) => ({
    file,
    sql: readFileSync(join(__dirname, 'init', file), 'utf8'),
  }))
  // the copy runs inside this file's transaction, syncing set already
  for (const { file, sql } of files) {
    for (const wrapper of ['BEGIN;\n', 'COMMIT;\n']) {
      if (sql.split(wrapper).length !== 2) {
        throw new Error(`${file}: expected exactly one ${wrapper.trim()}`)
      }
    }
  }
  for (const statement of REPLACE_ONLY) {
    const found = files.filter(({ sql }) => sql.match(statement)?.length === 1)
    if (found.length !== 1) {
      throw new Error(`expected one of ${COMPANION_FILES} to hold ${statement.source}`)
    }
  }
  return files
    .map(({ file, sql }) => {
      let copy = sql
      for (const wrapper of ['BEGIN;\n', 'COMMIT;\n']) copy = copy.replace(wrapper, '')
      for (const statement of REPLACE_ONLY) copy = copy.replace(statement, '')
      return `-- ${file}, with this project's ids and without its replacing statements\n${copy.replace(UUID, (id) => mapId(file, id))}`
    })
    .join('\n')
})()

// ---- fields --------------------------------------------------------------
// name = jsonb key in data; option fields carry their list key
const fieldDefs = [
  // table_name, level, name, label, field type, widget, list key (or null)
  ['checks', 2, 'typ', 'Typ', 'text', 'optionsFew', 'kontrolltyp'],
  ['checks', 2, 'bearbeiter', 'Bearbeiter/in', 'text', 'text', null],
  ['checks', 2, 'vitalitaet', 'Vitalität', 'text', 'text', null],
  ['checks', 2, 'ueberlebensrate', 'Überlebensrate (%)', 'integer', 'text', null],
  ['checks', 2, 'entwicklung', 'Entwicklung', 'text', 'optionsFew', 'entwicklung'],
  ['checks', 2, 'ursachen', 'Ursachen', 'text', 'textarea', null],
  ['checks', 2, 'erfolgsbeurteilung', 'Erfolgsbeurteilung', 'text', 'textarea', null],
  ['checks', 2, 'umsetzung_aendern', 'Änderung Umsetzung', 'text', 'textarea', null],
  ['checks', 2, 'kontrolle_aendern', 'Änderung Kontrolle', 'text', 'textarea', null],
  ['checks', 2, 'plan_vorhanden', 'Plan vorhanden', 'boolean', 'jesNo', null],
  ['checks', 2, 'flaeche', 'Fläche (m²)', 'integer', 'text', null],
  ['checks', 2, 'flaeche_ueberprueft', 'Fläche überprüft', 'boolean', 'jesNo', null],
  ['checks', 2, 'lr_delarze', 'Lebensraum (Delarze)', 'text', 'text', null],
  ['checks', 2, 'lr_umgebung_delarze', 'Lebensraum Umgebung (Delarze)', 'text', 'text', null],
  ['checks', 2, 'vegetationstyp', 'Vegetationstyp', 'text', 'text', null],
  ['checks', 2, 'konkurrenz', 'Konkurrenz', 'text', 'text', null],
  ['checks', 2, 'moosschicht', 'Moosschicht', 'text', 'text', null],
  ['checks', 2, 'krautschicht', 'Krautschicht', 'text', 'text', null],
  ['checks', 2, 'strauchschicht', 'Strauchschicht', 'text', 'text', null],
  ['checks', 2, 'baumschicht', 'Baumschicht', 'text', 'text', null],
  ['checks', 2, 'idealbiotop_uebereinstimmung', 'Übereinstimmung mit Idealbiotop', 'text', 'optionsFew', 'idbiotuebereinst'],
  ['checks', 2, 'handlungsbedarf', 'Handlungsbedarf', 'text', 'textarea', null],
  ['checks', 2, 'deckung_vegetation', 'Deckung Vegetation (%)', 'integer', 'text', null],
  ['checks', 2, 'deckung_nackter_boden', 'Deckung nackter Boden (%)', 'integer', 'text', null],
  ['checks', 2, 'deckung_ap_art', 'Deckung AP-Art (%)', 'integer', 'text', null],
  ['checks', 2, 'jungpflanzen_vorhanden', 'Jungpflanzen vorhanden', 'boolean', 'jesNo', null],
  ['checks', 2, 'vegetationshoehe_maximum', 'Vegetationshöhe maximal (cm)', 'integer', 'text', null],
  ['checks', 2, 'vegetationshoehe_mittel', 'Vegetationshöhe mittel (cm)', 'integer', 'text', null],
  ['checks', 2, 'gefaehrdung', 'Gefährdung', 'text', 'textarea', null],
  ['checks', 2, 'apber_nicht_relevant', 'Für AP-Bericht nicht relevant', 'boolean', 'jesNo', null],
  ['checks', 2, 'apber_nicht_relevant_grund', 'Grund: für AP-Bericht nicht relevant', 'text', 'text', null],
  // tpopmassn -> actions level 2
  ['actions', 2, 'typ', 'Typ', 'text', 'optionsMany', 'massntyp'],
  ['actions', 2, 'beschreibung', 'Beschreibung', 'text', 'textarea', null],
  ['actions', 2, 'bearbeiter', 'Bearbeiter/in', 'text', 'text', null],
  ['actions', 2, 'flaeche', 'Fläche (m²)', 'decimal', 'text', null],
  ['actions', 2, 'plan_vorhanden', 'Plan vorhanden', 'boolean', 'jesNo', null],
  ['actions', 2, 'plan_bezeichnung', 'Plan: Bezeichnung', 'text', 'text', null],
  ['actions', 2, 'markierung', 'Markierung', 'text', 'text', null],
  ['actions', 2, 'anz_pflanzen', 'Anzahl Pflanzen', 'integer', 'text', null],
  ['actions', 2, 'anz_triebe', 'Anzahl Triebe', 'integer', 'text', null],
  ['actions', 2, 'anz_pflanzstellen', 'Anzahl Pflanzstellen', 'integer', 'text', null],
  ['actions', 2, 'zieleinheit_anzahl', 'Zieleinheit: Anzahl', 'integer', 'text', null],
  ['actions', 2, 'zieleinheit_einheit', 'Zieleinheit: Einheit', 'text', 'optionsMany', 'zaehleinheit'],
  ['actions', 2, 'von_anzahl_individuen', 'Anzahl Individuen (Herkunft)', 'integer', 'text', null],
  ['actions', 2, 'herkunft_pop', 'Herkunft: Population', 'text', 'text', null],
  ['actions', 2, 'wirtspflanze', 'Wirtspflanze', 'text', 'text', null],
  ['actions', 2, 'sammeldatum', 'Sammeldatum', 'text', 'text', null],
  ['actions', 2, 'form', 'Form', 'text', 'text', null],
  ['actions', 2, 'pflanzanordnung', 'Pflanzanordnung', 'text', 'text', null],
  ['actions', 2, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  // pop -> places level 1
  ['places', 1, 'nr', 'Nr', 'integer', 'text', null],
  ['places', 1, 'name', 'Name', 'text', 'text', null],
  ['places', 1, 'status', 'Status', 'text', 'optionsFew', 'popstatus'],
  ['places', 1, 'status_unklar', 'Status unklar', 'boolean', 'jesNo', null],
  ['places', 1, 'status_unklar_begruendung', 'Begründung: Status unklar', 'text', 'textarea', null],
  // tpop -> places level 2
  ['places', 2, 'nr', 'Nr', 'integer', 'text', null],
  ['places', 2, 'flurname', 'Flurname', 'text', 'text', null],
  ['places', 2, 'gemeinde', 'Gemeinde', 'text', 'text', null],
  ['places', 2, 'radius', 'Radius (m)', 'integer', 'text', null],
  ['places', 2, 'hoehe', 'Höhe (m ü. M.)', 'integer', 'text', null],
  ['places', 2, 'exposition', 'Exposition', 'text', 'text', null],
  ['places', 2, 'klima', 'Klima', 'text', 'text', null],
  ['places', 2, 'neigung', 'Neigung', 'text', 'text', null],
  ['places', 2, 'boden_typ', 'Bodentyp', 'text', 'text', null],
  ['places', 2, 'boden_kalkgehalt', 'Boden: Kalkgehalt', 'text', 'text', null],
  ['places', 2, 'boden_durchlaessigkeit', 'Boden: Durchlässigkeit', 'text', 'text', null],
  ['places', 2, 'boden_humus', 'Boden: Humus', 'text', 'text', null],
  ['places', 2, 'boden_naehrstoffgehalt', 'Boden: Nährstoffgehalt', 'text', 'text', null],
  ['places', 2, 'boden_abtrag', 'Boden: Abtrag', 'text', 'text', null],
  ['places', 2, 'wasserhaushalt', 'Wasserhaushalt', 'text', 'text', null],
  ['places', 2, 'beschreibung', 'Beschreibung', 'text', 'textarea', null],
  ['places', 2, 'kataster_nr', 'Kataster-Nr.', 'text', 'text', null],
  ['places', 2, 'status', 'Status', 'text', 'optionsFew', 'popstatus'],
  ['places', 2, 'status_unklar', 'Status unklar', 'boolean', 'jesNo', null],
  ['places', 2, 'status_unklar_grund', 'Grund: Status unklar', 'text', 'textarea', null],
  ['places', 2, 'apber_relevant', 'Für AP-Bericht relevant', 'boolean', 'jesNo', null],
  ['places', 2, 'apber_relevant_grund', 'Grund: für AP-Bericht nicht relevant', 'text', 'optionsFew', 'apbergrund'],
  ['places', 2, 'eigentuemer', 'Eigentümer/in', 'text', 'text', null],
  ['places', 2, 'kontakt', 'Kontakt vor Ort', 'text', 'text', null],
  ['places', 2, 'nutzungszone', 'Nutzungszone', 'text', 'text', null],
  ['places', 2, 'bewirtschafter', 'Bewirtschafter/in', 'text', 'text', null],
  ['places', 2, 'bewirtschaftung', 'Bewirtschaftung', 'text', 'textarea', null],
  ['places', 2, 'ekfrequenz_startjahr', 'EK-Frequenz: Startjahr', 'integer', 'text', null],
  ['places', 2, 'ekfrequenz_abweichend', 'EK-Frequenz abweichend', 'boolean', 'jesNo', null],
  ['places', 2, 'ekf_kontrolleur', 'EK-Kontrolleur/in', 'text', 'text', null],
  ['places', 2, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  // popber/tpopber -> check_reports (per place level)
  ['check_reports', 1, 'entwicklung', 'Entwicklung', 'text', 'optionsFew', 'entwicklung'],
  ['check_reports', 1, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  ['check_reports', 2, 'entwicklung', 'Entwicklung', 'text', 'optionsFew', 'entwicklung'],
  ['check_reports', 2, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  // popmassnber/tpopmassnber -> action_reports
  ['action_reports', 1, 'beurteilung', 'Beurteilung', 'text', 'optionsFew', 'massnerfbeurt'],
  ['action_reports', 1, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  ['action_reports', 2, 'beurteilung', 'Beurteilung', 'text', 'optionsFew', 'massnerfbeurt'],
  ['action_reports', 2, 'bemerkungen', 'Bemerkungen', 'text', 'textarea', null],
  // ap -> subprojects
  ['subprojects', null, 'bearbeitung', 'Bearbeitungsstand', 'text', 'optionsFew', 'apbearbstand'],
  ['subprojects', null, 'umsetzung', 'Umsetzung', 'text', 'optionsFew', 'apumsetzung'],
  ['subprojects', null, 'bearbeiter', 'Bearbeiter/in', 'text', 'text', null],
  ['subprojects', null, 'ekf_beobachtungszeitpunkt', 'EK-Beobachtungszeitpunkt', 'text', 'text', null],
  // dropdown not radios: the zaehleinheit list has too many values
  ['subprojects', null, 'zielrelevant_einheit', 'Zielrelevante Einheit', 'text', 'optionsMany', 'zaehleinheit'],
]
const fieldId = (table, level, name) =>
  derivedId('field', `${table}:${level ?? 'x'}:${name}`)

// ---- row builders ---------------------------------------------------------
const out = []
const emit = (s) => out.push(s)

// apf2's ids are uuidv7 since its migration, and the migrated project uses
// them as they are. The example project derives its ids from them instead, one
// id per apf2 id whichever table it belongs to, so references between the
// rows hold; ps ids and apf2 ids correlate 1:1 in the migrated project
const apf2Id = (id) => (target.rekey ? derivedId('apf2', id) : id)
const place1Id = (popId) => apf2Id(popId)
const place2Id = (tpopId) => apf2Id(tpopId)
const checkId = (kontrId) => apf2Id(kontrId)
const checkTaxonId = (zaehlId) => apf2Id(zaehlId)
const actionId = (massnId) => apf2Id(massnId)
const subprojectId = (apId) => apf2Id(apId)

// apf2 pop/tpop label convention (createComputedLabels.sql): "nr: name/flurname"
const popName = (pop) =>
  pop.nr == null && !pop.name
    ? '(keine Nr): (kein Name)'
    : `${pop.nr ?? '(keine Nr)'}: ${pop.name ?? '(kein Name)'}`
const tpopName = (tpop) => {
  const flurname = tpop.flurname || tpop.gemeinde
  return `${tpop.nr ?? '(keine Nr)'}: ${flurname ?? '(kein Flurname)'}`
}

// non-null jsonb data per row: [key, value] pairs, null values dropped
const buildData = (entries, preserveEmpty = []) => {
  const obj = {}
  for (const [key, value] of entries) {
    if (value !== null && value !== undefined && (value !== '' || preserveEmpty.includes(key))) obj[key] = value
  }
  return Object.keys(obj).length ? obj : null
}

const places1 = []
const places2 = []
const checks = []
const actions = []
const checkReports = []
const actionReports = []
const subprojectReports = []
const checkTaxaByArt = new Map() // art index -> rows
const subprojectStartYears = new Map(
  data.arts.map((art) => [subprojectId(art.ap.id), parseInt(art.ap.start_jahr, 10)]),
)

const subprojectData = (art) =>
  buildData([
    ['bearbeitung', werteText('apBearbstand', art.ap.bearbeitung)],
    ['umsetzung', werteText('apUmsetzung', art.ap.umsetzung)],
    ['bearbeiter', adressName(art.ap.bearbeiter)],
    ['ekf_beobachtungszeitpunkt', art.ap.ekf_beobachtungszeitpunkt],
    ['zielrelevant_einheit', art.ap.zielrelevant_einheit],
  ])

data.arts.forEach((art, artIndex) => {
  for (const pop of art.pops) {
    places1.push({
      id: place1Id(pop.id),
      subproject: subprojectId(art.ap.id),
      level: 1,
      name: popName(pop),
      since: pop.bekannt_seit,
      geometry: pop.geom_point,
      histories: pop.histories ?? [],
      berichte: pop.berichte ?? [],
      massnberichte: pop.massnberichte ?? [],
      data: buildData([
        ['nr', pop.nr],
        ['name', pop.nr == null && pop.name === '' ? null : pop.name],
        ['status', werteText('popStatus', pop.status)],
        ['status_unklar', pop.status_unklar],
        ['status_unklar_begruendung', pop.status_unklar_begruendung],
      ], ['name']),
    })
    for (const ber of pop.berichte ?? []) {
      checkReports.push({
        id: apf2Id(ber.id),
        place: place1Id(pop.id),
        year: ber.jahr,
        data: buildData([
          ['entwicklung', werteText('entwicklung', ber.entwicklung)],
          ['bemerkungen', ber.bemerkungen],
        ]),
      })
    }
    for (const ber of pop.massnberichte ?? []) {
      actionReports.push({
        id: apf2Id(ber.id),
        place: place1Id(pop.id),
        year: ber.jahr,
        data: buildData([
          ['beurteilung', werteText('massnErfbeurt', ber.beurteilung)],
          ['bemerkungen', ber.bemerkungen],
        ]),
      })
    }
    for (const tpop of pop.tpops) {
      places2.push({
        id: place2Id(tpop.id),
        parent: place1Id(pop.id),
        subproject: subprojectId(art.ap.id),
        level: 2,
        name: tpopName(tpop),
        since: tpop.bekannt_seit,
        geometry: tpop.geom_point,
        histories: tpop.histories ?? [],
        berichte: tpop.berichte ?? [],
        massnberichte: tpop.massnberichte ?? [],
        relevant: tpop.apber_relevant,
        data: buildData([
          ['nr', tpop.nr],
          ['flurname', tpop.flurname],
          ['gemeinde', tpop.gemeinde],
          ['radius', tpop.radius],
          ['hoehe', tpop.hoehe],
          ['exposition', tpop.exposition],
          ['klima', tpop.klima],
          ['neigung', tpop.neigung],
          ['boden_typ', tpop.boden_typ],
          ['boden_kalkgehalt', tpop.boden_kalkgehalt],
          ['boden_durchlaessigkeit', tpop.boden_durchlaessigkeit],
          ['boden_humus', tpop.boden_humus],
          ['boden_naehrstoffgehalt', tpop.boden_naehrstoffgehalt],
          ['boden_abtrag', tpop.boden_abtrag],
          ['wasserhaushalt', tpop.wasserhaushalt],
          ['beschreibung', tpop.beschreibung],
          ['kataster_nr', tpop.kataster_nr],
          ['status', werteText('popStatus', tpop.status)],
          ['status_unklar', tpop.status_unklar],
          ['status_unklar_grund', tpop.status_unklar_grund],
          ['apber_relevant', tpop.apber_relevant],
          ['apber_relevant_grund', werteText('apberRelevantGrund', tpop.apber_relevant_grund)],
          ['eigentuemer', tpop.eigentuemer],
          ['kontakt', tpop.kontakt],
          ['nutzungszone', tpop.nutzungszone],
          ['bewirtschafter', tpop.bewirtschafter],
          ['bewirtschaftung', tpop.bewirtschaftung],
          ['ekfrequenz_startjahr', tpop.ekfrequenz_startjahr],
          ['ekfrequenz_abweichend', tpop.ekfrequenz_abweichend],
          ['ekf_kontrolleur', adressName(tpop.ekf_kontrolleur)],
          ['bemerkungen', tpop.bemerkungen],
        ], ['gemeinde']),
      })
      for (const ber of tpop.berichte ?? []) {
        checkReports.push({
          id: apf2Id(ber.id),
          place: place2Id(tpop.id),
          year: ber.jahr,
          data: buildData([
            ['entwicklung', werteText('entwicklung', ber.entwicklung)],
            ['bemerkungen', ber.bemerkungen],
          ]),
        })
      }
      for (const ber of tpop.massnberichte ?? []) {
        actionReports.push({
          id: apf2Id(ber.id),
          place: place2Id(tpop.id),
          year: ber.jahr,
          data: buildData([
            ['beurteilung', werteText('massnErfbeurt', ber.beurteilung)],
            ['bemerkungen', ber.bemerkungen],
          ]),
        })
      }
      for (const massn of tpop.massnahmen) {
        // same convention as checks: year-only rows get January 1st
        const date =
          // apf2's queries use the jahr column; when the datum's year
          // contradicts it (data-entry errors like 1969 for 2009), jahr wins
          massn.jahr !== null ?
            (massn.datum && parseInt(massn.datum.slice(0, 4), 10) === massn.jahr ?
              massn.datum
            : `${massn.jahr}-01-01`)
          : massn.datum
        actions.push({
          id: actionId(massn.id),
          place: place2Id(tpop.id),
          date,
          data: buildData([
            ['typ', werteText('massnTyp', massn.typ)],
            ['beschreibung', massn.beschreibung],
            ['bearbeiter', adressName(massn.bearbeiter)],
            ['flaeche', massn.flaeche],
            ['plan_vorhanden', massn.plan_vorhanden],
            ['plan_bezeichnung', massn.plan_bezeichnung],
            ['markierung', massn.markierung],
            ['anz_pflanzen', massn.anz_pflanzen],
            ['anz_triebe', massn.anz_triebe],
            ['anz_pflanzstellen', massn.anz_pflanzstellen],
            ['zieleinheit_anzahl', massn.zieleinheit_anzahl],
            ['zieleinheit_einheit', werteText('einheit', massn.zieleinheit_einheit)],
            ['von_anzahl_individuen', massn.von_anzahl_individuen],
            ['herkunft_pop', massn.herkunft_pop],
            ['wirtspflanze', massn.wirtspflanze],
            ['sammeldatum', massn.sammeldatum],
            ['form', massn.form],
            ['pflanzanordnung', massn.pflanzanordnung],
            ['bemerkungen', massn.bemerkungen],
          ]),
        })
      }
      for (const kontr of tpop.kontrollen) {
        // apf2 has rows with only jahr; keep them with a deterministic date
        // some dump rows have the literal string "null" in the datum field
        const rawDatum = kontr.datum === 'null' ? null : kontr.datum
        const date =
          rawDatum ?? (kontr.jahr !== null && kontr.jahr !== undefined ? `${kontr.jahr}-01-01` : null)
        checks.push({
          id: checkId(kontr.id),
          place: place2Id(tpop.id),
          date,
          // A source null sorts last; an absent key identifies an old import.
          sourceOrder: { apflora_jahr: kontr.jahr ?? null, apflora_datum: rawDatum ?? null },
          data: buildData([
            ['typ', kontr.typ],
            ['bearbeiter', adressName(kontr.bearbeiter)],
            ['vitalitaet', kontr.vitalitaet],
            ['ueberlebensrate', kontr.ueberlebensrate],
            ['entwicklung', werteText('entwicklung', kontr.entwicklung)],
            ['ursachen', kontr.ursachen],
            ['erfolgsbeurteilung', kontr.erfolgsbeurteilung],
            ['umsetzung_aendern', kontr.umsetzung_aendern],
            ['kontrolle_aendern', kontr.kontrolle_aendern],
            ['plan_vorhanden', kontr.plan_vorhanden],
            ['flaeche', kontr.flaeche],
            ['flaeche_ueberprueft', kontr.flaeche_ueberprueft],
            ['lr_delarze', kontr.lr_delarze],
            ['lr_umgebung_delarze', kontr.lr_umgebung_delarze],
            ['vegetationstyp', kontr.vegetationstyp],
            ['konkurrenz', kontr.konkurrenz],
            ['moosschicht', kontr.moosschicht],
            ['krautschicht', kontr.krautschicht],
            ['strauchschicht', kontr.strauchschicht],
            ['baumschicht', kontr.baumschicht],
            ['idealbiotop_uebereinstimmung', werteText('idbiotuebereinst', kontr.idealbiotop_uebereinstimmung)],
            ['handlungsbedarf', kontr.handlungsbedarf],
            ['deckung_vegetation', kontr.deckung_vegetation],
            ['deckung_nackter_boden', kontr.deckung_nackter_boden],
            ['deckung_ap_art', kontr.deckung_ap_art],
            ['jungpflanzen_vorhanden', kontr.jungpflanzen_vorhanden],
            ['vegetationshoehe_maximum', kontr.vegetationshoehe_maximum],
            ['vegetationshoehe_mittel', kontr.vegetationshoehe_mittel],
            ['gefaehrdung', kontr.gefaehrdung],
            ['apber_nicht_relevant', kontr.apber_nicht_relevant],
            ['apber_nicht_relevant_grund', kontr.apber_nicht_relevant_grund],
          ]),
        })
        for (const z of kontr.zaehl) {
          if (z.anzahl == null && z.methode == null && z.einheit == null) continue
          const methode = werteText('methode', z.methode)
          if (z.methode != null && methode == null) {
            throw new Error(`Unknown counting method code: ${z.methode}`)
          }
          const rows = checkTaxaByArt.get(artIndex) ?? []
          rows.push({
            id: checkTaxonId(z.id),
            check: checkId(kontr.id),
            unit: z.einheit == null ? null : unitId(z.einheit),
            quantity: z.anzahl,
            data: buildData([['methode', methode]]),
          })
          checkTaxaByArt.set(artIndex, rows)
        }
      }
    }
  }
})

// ---- observations (apf2: beob) --------------------------------------------
// One observation_import per art and quelle (id_field and coordinates differ
// per source); one observation per beob. apf2's datum/autor/quelle columns
// are added into the data jsonb so ps labels can reference them. The
// geometry comes from apf2's geom_point — the sources' data carries no
// extractable coordinates (Info Flora 2017 delivers 1-km-grid precision
// only) — hence geometry_method stays NULL
const observationImports = []
const observations = []
let observationsWithoutSourceId = 0
const place2Ids = new Set(places2.map((p) => p.id))
const observationImportId = (apId, quelle) =>
  derivedId('observation_import', `${apId}:${quelle}`)
// mirrors apf2's beob_label (createComputedLabels.sql) via label_creation
const observationLabelCreation = [
  { type: 'field', value: 'datum', id: 'datum' },
  { type: 'separator', value: ': ', id: 'sep-colon' },
  { type: 'field', value: 'autor', id: 'autor' },
  { type: 'separator', value: ' (', id: 'sep-open' },
  { type: 'field', value: 'quelle', id: 'quelle' },
  { type: 'separator', value: ')', id: 'sep-close' },
]

data.arts.forEach((art) => {
  if (configurationOnly) return
  const byQuelle = new Map()
  for (const b of art.beobachtungen ?? []) {
    const list = byQuelle.get(b.quelle) ?? []
    list.push(b)
    byQuelle.set(b.quelle, list)
  }
  for (const [quelle, rows] of byQuelle) {
    const idField = rows[0].id_field
    if (rows.some((r) => r.id_field !== idField)) {
      throw new Error(`quelle ${quelle}: inconsistent id_field`)
    }
    observationImports.push({
      id: observationImportId(subprojectId(art.ap.id), quelle),
      subproject: subprojectId(art.ap.id),
      // apf2 has no import entity — the quelle column IS the import's name
      name: quelle,
      idField,
      insertedCount: rows.length,
    })
    for (const b of rows) {
      if (b.tpop_id && !place2Ids.has(apf2Id(b.tpop_id))) {
        throw new Error(`beob ${b.id}: assigned to unknown tpop ${b.tpop_id}`)
      }
      const idInSource = b.data?.[idField]
      if (idInSource === null || idInSource === undefined) {
        observationsWithoutSourceId++
      }
      const dataObj = { ...b.data }
      if (b.datum) dataObj.datum = b.datum
      if (b.autor) dataObj.autor = b.autor
      dataObj.quelle = quelle
      observations.push({
        id: apf2Id(b.id),
        importId: observationImportId(subprojectId(art.ap.id), quelle),
        place: b.tpop_id ? apf2Id(b.tpop_id) : null,
        notToAssign: b.nicht_zuordnen === true,
        absence: b.absenz === true,
        comment: b.bemerkungen ?? null,
        data: dataObj,
        idInSource: idInSource == null ? null : String(idInSource),
        geometry: b.geom_point,
        label: `${b.datum ? b.datum.replaceAll('-', '.') : '(kein Datum)'}: ${b.autor ?? '(kein Autor)'} (${quelle})`,
      })
    }
  }
})

// The seed replaces its own rows delete-first, refreshes labels and counts
// what it expects. All of that is scoped to the species this file seeds, not to
// the whole project: a file generated for a few species must leave the other
// species of the project untouched (adding species to a live database). For a
// full seed the two are the same.
const seededScope = (column) =>
  `${column} IN (${data.arts.map((art) => q(subprojectId(art.ap.id))).join(', ')})`

// ---- SQL assembly ---------------------------------------------------------
emit('-- GENERATED FILE - DO NOT EDIT')
emit(`-- Source: ${relative(projectRoot, jsonPath)} (extracted from the apf2 dump)`)
emit(
  `-- Regenerate with: ${target.private ? 'npm run apflora:import:migrated (dev stack); for production see CLAUDE.md' : 'npm run apflora:import:example (dev stack); for the public seed see CLAUDE.md'}`,
)
emit(`-- Extracted: ${data.meta.extractedAt}`)
emit(`-- Project: ${target.name} (${PROJECT_ID})`)
if (target.private) {
  emit('-- PRIVATE: unpublished species for the owner only. Never commit this file,')
  emit('-- never copy it into an init directory, never ship it in an image')
  emit('-- Re-applying resets the species in this file to the apf2 data where the seed')
  emit('-- replaces rows (actions, subproject reports, goals, observations, history);')
  emit('-- everything else is left alone. Add species with a seed for the new ones only')
}
emit('--')
emit(`-- Example data from apflora.ch for ${data.arts.length} species:`)
for (const art of data.arts) {
  const popCount = art.pops.length
  const tpopCount = art.pops.reduce((s, p) => s + p.tpops.length, 0)
  const kontrCount = art.pops.reduce(
    (s, p) => s + p.tpops.reduce((ss, t) => ss + t.kontrollen.length, 0),
    0,
  )
  const massnCount = art.pops.reduce(
    (s, p) => s + p.tpops.reduce((ss, t) => ss + t.massnahmen.length, 0),
    0,
  )
  const beobArtCount = (art.beobachtungen ?? []).length
  emit(`--   ${art.taxonomie.artname}: ${popCount} Populationen, ${tpopCount} Teil-Populationen, ${kontrCount} Kontrollen, ${massnCount} Massnahmen, ${beobArtCount} Beobachtungen`)
}
emit('BEGIN;')
if (applyLater) {
  // lets the SQL run against a database where 12_writePermissionTriggers and
  // the sync-ignore triggers already exist (re-running against a live stack)
  emit(`SET LOCAL electric.syncing TO 'true';`)
}

// the project keeps apf2's order of its dated lists (apfloraRowOrder.mjs);
// 33_apfloraRowOrder.sql gives it to the pinned public seed
const rowOrderColumns = Object.keys(apfloraRowOrder)
  .map((table) => `${table}_order_by`)
  .join(', ')
const rowOrderValues = Object.values(apfloraRowOrder).map(q).join(', ')

if (target.private) {
  // the owner's account owns the project. Resolved here, when the seed
  // runs: account ids differ per database
  emit('-- project (owned by the account of APF2_OWNER_EMAIL, resolved when the seed runs)')
  emit(`DO $$`)
  emit(`BEGIN`)
  emit(`  IF NOT EXISTS (SELECT 1 FROM accounts a JOIN users u ON u.user_id = a.user_id WHERE lower(u.email) = ${q(ownerEmail)}) THEN`)
  emit(`    RAISE EXCEPTION 'apflora seed: no account for the owner %', ${q(ownerEmail)};`)
  emit(`  END IF;`)
  emit(`END $$;`)
  emit(
    `INSERT INTO projects(project_id, account_id, name, label, subproject_name_singular, subproject_name_plural, places_label_by, ${rowOrderColumns})`,
  )
  emit(
    `  SELECT ${q(PROJECT_ID)}, a.account_id, ${q(target.name)}, ${q(target.name)}, 'Art', 'Arten', 'name', ${rowOrderValues}`,
  )
  emit(`  FROM accounts a JOIN users u ON u.user_id = a.user_id WHERE lower(u.email) = ${q(ownerEmail)}`)
  emit(`  ON CONFLICT (project_id) DO NOTHING;`)
} else {
  emit('-- project (owner role for the demo account is set by insert trigger)')
  emit(
    `INSERT INTO projects(project_id, account_id, name, label, subproject_name_singular, subproject_name_plural, places_label_by, ${rowOrderColumns}) values`,
  )
  emit(
    `  (${q(PROJECT_ID)}, ${q(ACCOUNT_ID)}, ${q(target.name)}, ${q(target.name)}, 'Art', 'Arten', 'name', ${rowOrderValues})`,
  )
  emit(`  ON CONFLICT (project_id) DO NOTHING;`)
}
emit(`SELECT provision_project_area_layer(${q(PROJECT_ID)});`)

// place level names in all four languages: the map derives its own layer
// labels from them ('Populationen', 'Teil-Population: Kontrollen', ...) and
// falls back to generic labels (Places/Checks/Actions) where they are missing
const placeLevelDefs = [
  {
    id: PLACE_LEVEL_1_ID,
    level: 1,
    orderBy: 'data:nr,data:name',
    names: {
      de: ['Population', 'Populationen'],
      en: ['Population', 'Populations'],
      fr: ['Population', 'Populations'],
      it: ['Popolazione', 'Popolazioni'],
    },
  },
  {
    id: PLACE_LEVEL_2_ID,
    level: 2,
    orderBy: 'data:nr,data:flurname',
    names: {
      de: ['Teil-Population', 'Teil-Populationen'],
      en: ['Sub-Population', 'Sub-Populations'],
      fr: ['Sous-population', 'Sous-populations'],
      it: ['Sottopopolazione', 'Sottopopolazioni'],
    },
  },
]

const apfloraPlaceRecipe = (level) => [
  { type: 'field', value: 'data:nr', default: '(keine Nr)' },
  { type: 'separator', value: ': ' },
  level === 1
    ? { type: 'field', value: 'data:name', default: '(kein Name)', allow_empty: true }
    : { type: 'field', value: 'data:flurname', fallback_fields: ['data:gemeinde'], allow_empty_fallback_fields: ['data:gemeinde'], default: '(kein Flurname)' },
]

emit('-- place levels')
emit(
  `INSERT INTO place_levels(place_level_id, project_id, level, name_singular_de, name_plural_de, name_singular_en, name_plural_en, name_singular_fr, name_plural_fr, name_singular_it, name_plural_it, checks, check_quantities, check_taxa, check_reports, check_report_quantities, actions, action_quantities, action_taxa, action_reports, action_report_quantities, table_views, label_recipe, order_by) values`,
)
placeLevelDefs.forEach((def, i) => {
  const [sgDe, plDe] = def.names.de
  const [sgEn, plEn] = def.names.en
  const [sgFr, plFr] = def.names.fr
  const [sgIt, plIt] = def.names.it
  const config =
    def.level === 1
      ? 'false, false, false, true, true, false, false, false, true, true'
      : 'false, true, true, true, true, true, true, true, true, true'
  emit(
    `  (${q(def.id)}, ${q(PROJECT_ID)}, ${def.level}, ${q(sgDe)}, ${q(plDe)}, ${q(sgEn)}, ${q(plEn)}, ${q(sgFr)}, ${q(plFr)}, ${q(sgIt)}, ${q(plIt)}, ${config}, ${def.level === 1 ? `'{}'::jsonb` : jsonbOrNull(tableViewsMap())}, ${jsonbOrNull(apfloraPlaceRecipe(def.level))}, ${q(def.orderBy)})${i < placeLevelDefs.length - 1 ? ',' : ''}`,
  )
})
emit(`  ON CONFLICT (place_level_id) DO NOTHING;`)
emit('-- separate UPDATEs because the sync-ignore trigger suppresses ON CONFLICT DO UPDATE')
for (const def of placeLevelDefs) {
  const setNames = ['de', 'en', 'fr', 'it']
    .flatMap((lang) => {
    const [sg, pl] = def.names[lang]
    return [`name_singular_${lang} = ${q(sg)}`, `name_plural_${lang} = ${q(pl)}`]
  }).join(', ')
  const config =
    def.level === 2
      ? `, checks = false, table_views = ${jsonbOrNull(tableViewsMap())}`
      : ''
  emit(
    `UPDATE place_levels pl SET ${setNames}${config}, order_by = CASE WHEN p.places_order_by IS NULL OR p.places_order_by = 'nr,name,flurname' THEN coalesce(pl.order_by, ${q(def.orderBy)}) ELSE pl.order_by END FROM projects p WHERE pl.place_level_id = ${q(def.id)} AND pl.project_id = p.project_id AND p.project_id = ${q(PROJECT_ID)};`,
  )
}

// own vector layers for the geometry tables. On regular inserts,
// projects_create_vector_layers_trigger (level 1 trio) and
// place_levels_create_vector_layers_trigger (level 2) create them, and
// vector_layers_insert_trigger adds a display and a presentation per layer.
// All three skip while electric.syncing is set, so replicate them here —
// but only for places: apf2's massnahmen and kontrollen carry no own
// geometries (apflora.ch presents them at their TPop's location), so
// actions/checks layers would stay empty; level-1 ones anyway, as apf2 has
// no pop-level massnahmen or kontrollen at all. Observation layers are
// client-created once observations exist
const ownVectorLayerDefs = [
  ['places_1', 'places', 1],
  ['places_2', 'places', 2],
]
const vectorLayerId = (name) => derivedId('vector_layer', name)
const vectorLayerDisplayId = (name) => derivedId('vector_layer_display', name)
const layerPresentationId = (name) => derivedId('layer_presentation', name)
const ownVectorLayerNames = () =>
  ownVectorLayerDefs.map(([name]) => q(name)).join(', ')

emit('-- own vector layers (places/actions/checks), replicating the triggers')
emit('-- that skip while electric.syncing is set')
emit(`INSERT INTO vector_layers(vector_layer_id, project_id, type, own_table, own_table_level, name) values`)
ownVectorLayerDefs.forEach(([name, table, level], i) => {
  emit(
    `  (${q(vectorLayerId(name))}, ${q(PROJECT_ID)}, 'own', '${table}', ${level}, ${q(name)})${i < ownVectorLayerDefs.length - 1 ? ',' : ''}`,
  )
})
emit(`  ON CONFLICT ON CONSTRAINT vector_layer_names_should_be_unique_in_project DO NOTHING;`)
emit('-- one display and one presentation per layer, like vector_layers_insert_trigger')
emit(`INSERT INTO vector_layer_displays(vector_layer_display_id, vector_layer_id)`)
emit(
  `  SELECT v.vld_id, vl.vector_layer_id FROM (VALUES ${ownVectorLayerDefs.map(([name]) => `(${q(vectorLayerDisplayId(name))}::uuid, ${q(name)}::text)`).join(', ')}) AS v(vld_id, name)`,
)
emit(
  `  JOIN vector_layers vl ON vl.project_id = ${q(PROJECT_ID)} AND vl.name = v.name`,
)
emit(
  `  WHERE NOT EXISTS (SELECT 1 FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id);`,
)
emit(`INSERT INTO layer_presentations(layer_presentation_id, vector_layer_id, project_id)`)
emit(
  `  SELECT v.lp_id, vl.vector_layer_id, ${q(PROJECT_ID)} FROM (VALUES ${ownVectorLayerDefs.map(([name]) => `(${q(layerPresentationId(name))}::uuid, ${q(name)}::text)`).join(', ')}) AS v(lp_id, name)`,
)
emit(
  `  JOIN vector_layers vl ON vl.project_id = ${q(PROJECT_ID)} AND vl.name = v.name`,
)
emit(
  `  WHERE NOT EXISTS (SELECT 1 FROM layer_presentations lp WHERE lp.vector_layer_id = vl.vector_layer_id);`,
)

emit('-- table views (Feld-Kontrollen / Freiwilligen-Kontrollen as views on checks)')
const checkOrderBy = 'column:source_year,column:source_date'
emit(
  `INSERT INTO table_views(table_view_id, project_id, table_name, name_singular_de, name_plural_de, name_singular_en, name_plural_en, name_singular_fr, name_plural_fr, name_singular_it, name_plural_it, filter, label_by, sort, order_by) values`,
)
tableViewDefs.forEach((view, i) => {
  emit(
    `  (${q(tableViewId(view.key))}, ${q(PROJECT_ID)}, 'checks', ${q(view.deSingular)}, ${q(view.dePlural)}, ${q(view.enSingular)}, ${q(view.enPlural)}, ${q(view.frSingular)}, ${q(view.frPlural)}, ${q(view.itSingular)}, ${q(view.itPlural)}, ${jsonbOrNull([view.filter])}, ${jsonbOrNull(view.labelBy.length ? view.labelBy : null)}, ${view.sort}, ${q(checkOrderBy)})${i < tableViewDefs.length - 1 ? ',' : ''}`,
  )
})
emit(`  ON CONFLICT (table_view_id) DO NOTHING;`)
tableViewDefs.forEach((view) => {
  emit(
    `UPDATE table_views SET table_name = 'checks', name_singular_de = ${q(view.deSingular)}, name_plural_de = ${q(view.dePlural)}, name_singular_en = ${q(view.enSingular)}, name_plural_en = ${q(view.enPlural)}, name_singular_fr = ${q(view.frSingular)}, name_plural_fr = ${q(view.frPlural)}, name_singular_it = ${q(view.itSingular)}, name_plural_it = ${q(view.itPlural)}, filter = ${jsonbOrNull([view.filter])}, label_by = ${jsonbOrNull(view.labelBy.length ? view.labelBy : null)}, sort = ${view.sort}, order_by = coalesce(order_by, ${q(checkOrderBy)}) WHERE table_view_id = ${q(tableViewId(view.key))} AND project_id = ${q(PROJECT_ID)};`,
  )
})

emit('-- subprojects (one per species)')
emit(`INSERT INTO subprojects(subproject_id, project_id, name, start_year, data) values`)
data.arts.forEach((art, i) => {
  emit(
    `  (${q(subprojectId(art.ap.id))}, ${q(PROJECT_ID)}, ${q(art.taxonomie.artname)}, ${intOrNull(art.ap.start_jahr)}, ${jsonbOrNull(subprojectData(art))})${i < data.arts.length - 1 ? ',' : ''}`,
  )
})
emit(`  ON CONFLICT (subproject_id) DO NOTHING;`)
emit('-- separate UPDATE because the sync-ignore trigger suppresses ON CONFLICT DO UPDATE')
for (const art of data.arts) {
  // only where the data differs: a re-run leaves an unchanged row untouched
  // (the versioning trigger would archive a version of it otherwise)
  const dataSql = jsonbOrNull(subprojectData(art))
  emit(
    `UPDATE subprojects SET data = ${dataSql} WHERE subproject_id = ${q(subprojectId(art.ap.id))} AND data IS DISTINCT FROM ${dataSql};`,
  )
}

// taxonomies beyond DB-TAXREF (2017) that the arts reference (e.g. SISF
// stoneworts): project-owned like the 11a taxonomies, only the needed taxa
for (const [taxonomyName, byTaxid] of extraTaxaByTaxonomy) {
  const needed = data.arts
    .filter((art) => art.taxonomie.taxonomie_name === taxonomyName)
    .map((art) => String(art.taxonomie.taxid))
  emit(`-- taxonomy ${taxonomyName} (${needed.length} taxa used by the imported arts)`)
  emit(`INSERT INTO taxonomies(project_id, name, type)`)
  emit(
    `  SELECT ${q(PROJECT_ID)}, ${q(taxonomyName)}, 'species'`,
  )
  emit(
    `  WHERE NOT EXISTS (SELECT 1 FROM taxonomies WHERE project_id = ${q(PROJECT_ID)} AND name = ${q(taxonomyName)});`,
  )
  for (let i = 0; i < needed.length; i += 500) {
    const chunk = needed.slice(i, i + 500)
    emit(`INSERT INTO taxa(taxonomy_id, name, id_in_source)`)
    emit(
      `  SELECT ta.taxonomy_id, v.name, v.id_in_source FROM (VALUES ${chunk
        .map((taxid) => `(${q(byTaxid.get(taxid))}, ${q(taxid)})`)
        .join(', ')}) AS v(name, id_in_source)`,
    )
    emit(
      `  CROSS JOIN (SELECT taxonomy_id FROM taxonomies WHERE project_id = ${q(PROJECT_ID)} AND name = ${q(taxonomyName)}) ta`,
    )
    emit(
      `  WHERE NOT EXISTS (SELECT 1 FROM taxa t WHERE t.taxonomy_id = ta.taxonomy_id AND t.id_in_source = v.id_in_source);`,
    )
  }
}

// the private project has its own copy of the taxonomies the arts reference,
// like 11a gives the example project its DB-TAXREF (2017):
// subproject_taxa and check_taxa reference them, and every client enforces
// the foreign keys, so the referenced rows must be inside the project
if (target.private) {
  const taxonomyNames = [
    ...new Set(data.arts.map((art) => art.taxonomie.taxonomie_name ?? TAXONOMY_NAME)),
  ]
  const names = taxonomyNames.map(q).join(', ')
  emit(`-- the project's own copy of the example project's ${names}`)
  emit(`INSERT INTO taxonomies(project_id, name, type)`)
  emit(`  SELECT ${q(PROJECT_ID)}, t.name, t.type FROM taxonomies t`)
  emit(`  WHERE t.project_id = ${q(EXAMPLE_PROJECT_ID)} AND t.name IN (${names})`)
  emit(`    AND NOT EXISTS (SELECT 1 FROM taxonomies x WHERE x.project_id = ${q(PROJECT_ID)} AND x.name = t.name);`)
  emit(`INSERT INTO taxa(taxonomy_id, name, id_in_source)`)
  emit(`  SELECT own.taxonomy_id, src.name, src.id_in_source`)
  emit(`  FROM taxonomies src_tax JOIN taxa src USING (taxonomy_id)`)
  emit(`  JOIN taxonomies own ON own.project_id = ${q(PROJECT_ID)} AND own.name = src_tax.name`)
  emit(`  WHERE src_tax.project_id = ${q(EXAMPLE_PROJECT_ID)} AND src_tax.name IN (${names})`)
  emit(`    AND NOT EXISTS (SELECT 1 FROM taxa x WHERE x.taxonomy_id = own.taxonomy_id AND x.id_in_source = src.id_in_source);`)
}

emit('-- link subprojects to their taxon in the seeded taxonomy of its source')
for (const art of data.arts) {
  emit(
    `INSERT INTO subproject_taxa(subproject_taxon_id, subproject_id, taxon_id)`,
  )
  emit(
    `  SELECT ${q(apf2Id(art.taxonomie.id))}, ${q(subprojectId(art.ap.id))}, t.taxon_id`,
  )
  emit(
    `  FROM taxa t JOIN taxonomies USING (taxonomy_id)`,
  )
  emit(
    `  WHERE t.id_in_source = ${q(art.taxonomie.taxid)} AND taxonomies.name = ${q(art.taxonomie.taxonomie_name ?? TAXONOMY_NAME)} AND taxonomies.project_id = ${q(PROJECT_ID)}`,
  )
  emit(`  ON CONFLICT (subproject_taxon_id) DO NOTHING;`)
}

emit('-- lists for option fields')
const listsStart = out.length
if (configurationOnly) {
  emit('CREATE TEMP TABLE apflora_new_value_lists (list_id uuid PRIMARY KEY) ON COMMIT DROP;')
  emit('WITH inserted_lists AS (')
}
emit(`INSERT INTO lists(list_id, project_id, name, value_type) values`)
listsToInsert.forEach(([key, name], i) => {
  emit(
    `  (${q(listId(key))}, ${q(PROJECT_ID)}, ${q(name)}, 'text')${i < listsToInsert.length - 1 ? ',' : ''}`,
  )
})
emit(configurationOnly
  ? `  ON CONFLICT (list_id) DO NOTHING RETURNING list_id) INSERT INTO pg_temp.apflora_new_value_lists SELECT list_id FROM inserted_lists;`
  : `  ON CONFLICT (list_id) DO NOTHING;`)

const listValuesSql = []
for (const [key, , werteKey, only] of listsToInsert) {
  let entries = data.werte[werteKey]
    .slice()
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
  if (only) entries = entries.filter((w) => only.includes(w.text))
  for (const w of entries) {
    listValuesSql.push(
      `  (${q(listValueId(key, w.text))}::uuid, ${q(listId(key))}::uuid, ${q(w.text)}::text, ${intOrNull(w.sort)}::integer, ${boolOrNull(w.historic)}::boolean)`,
    )
  }
}
emit('-- list values (labels double as the value stored in data jsonb)')
if (listValuesSql.length) {
  if (configurationOnly) {
    emit(`INSERT INTO list_values(list_value_id, list_id, value_text, sort, obsolete)`)
    emit(`SELECT v.* FROM (VALUES\n${listValuesSql.join(',\n')}\n) v(list_value_id, list_id, value_text, sort, obsolete) JOIN pg_temp.apflora_new_value_lists i USING (list_id)`)
  } else {
    emit(`INSERT INTO list_values(list_value_id, list_id, value_text, sort, obsolete) values`)
    emit(listValuesSql.join(',\n'))
  }
  emit(`  ON CONFLICT (list_value_id) DO NOTHING;`)
}
const listsEnd = out.length

emit('-- units from apf2 zaehl-einheiten actually used')
const einheitText = Object.fromEntries(
  data.werte.einheit.map((w) => [parseInt(w.code, 10), w.text]),
)
const einheitEntries = [...new Set([...usedEinheiten, ...companionUnitCodes])].sort((a, b) => a - b)
if (einheitEntries.length) {
  emit(`INSERT INTO units(unit_id, project_id, name, summable, sort, type) values`)
  einheitEntries.forEach((code, i) => {
    const name = einheitText[code]
    if (name == null) throw new Error(`Unknown counting unit code: ${code}`)
    // "Art ist vorhanden" is a presence statement, not a summable quantity
    const summable = !name.startsWith('Art ist')
    emit(
      `  (${q(unitId(code))}, ${q(PROJECT_ID)}, ${q(name)}, ${summable}, ${code}, 'numeric')${i < einheitEntries.length - 1 ? ',' : ''}`,
    )
  })
  emit(`  ON CONFLICT (unit_id) DO NOTHING;`)
}
if (defaultUnitEinheit != null) {
  emit(`UPDATE projects SET check_taxa_default_unit_id = ${q(unitId(defaultUnitEinheit))}`)
  emit(`  WHERE project_id = ${q(PROJECT_ID)};`)
}

emit('-- fields defining the forms on checks, places and subprojects')
const fieldsStart = out.length
if (!configurationOnly) {
  emit(
    `INSERT INTO fields(project_id, field_id, table_name, level, field_type_id, widget_type_id, name, field_label, list_id) values`,
  )
  fieldDefs.forEach(([table, level, name, label, ftype, widget, listKey], i) => {
    emit(
      `  (${q(PROJECT_ID)}, ${q(fieldId(table, level, name))}, ${q(table)}, ${level === null ? 'null' : level}, ${q(FIELD_TYPE[ftype])}, ${q(WIDGET[widget])}, ${q(name)}, ${q(label)}, ${listKey ? q(listId(listKey)) : 'null'})${i < fieldDefs.length - 1 ? ',' : ''}`,
    )
  })
  emit(`  ON CONFLICT (field_id) DO NOTHING;`)
}
for (const [table, level, name, label, listKey] of [
  ['check_taxa', 2, 'methode', 'Zählmethode', 'methode'],
  ['goals', null, 'typ', 'Typ', 'zieltyp'],
]) {
  emit(`INSERT INTO fields(project_id, field_id, table_name, level, field_type_id, widget_type_id, name, field_label, list_id)`)
  emit(`  SELECT ${q(PROJECT_ID)}, ${q(fieldId(table, level, name))}, ${q(table)}, ${level === null ? 'null' : level}, ${q(FIELD_TYPE.text)}, ${q(WIDGET.optionsFew)}, ${q(name)}, ${q(label)}, ${q(listId(listKey))}`)
  emit(`  WHERE NOT EXISTS (SELECT 1 FROM fields WHERE project_id = ${q(PROJECT_ID)} AND table_name = ${q(table)} AND level IS NOT DISTINCT FROM ${level === null ? 'null' : level} AND name = ${q(name)})`)
  if (configurationOnly) emit(`    AND EXISTS (SELECT 1 FROM pg_temp.apflora_new_value_lists WHERE list_id = ${q(listId(listKey))})`)
  emit(`  ON CONFLICT (field_id) DO NOTHING;`)
}
const fieldsEnd = out.length

// chunked multi-row inserts
const emitChunked = (label, columns, rows, chunkSize = 500) => {
  emit(`-- ${label} (${rows.length} rows)`)
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    emit(`INSERT INTO ${columns.table}(${columns.cols.join(', ')}) values`)
    emit(chunk.map((r) => `  (${r.join(', ')})`).join(',\n'))
    emit(`  ON CONFLICT (${columns.pk}) ${columns.conflict ?? 'DO NOTHING'};`)
  }
}

emitChunked('places level 1 (apf2: pop)', {
  table: 'places',
  cols: ['place_id', 'subproject_id', 'level', 'name', 'since', 'geometry', 'data'],
  pk: 'place_id',
  // upserted (not deleted) so place_roles and other grants on existing
  // databases survive re-seeding (deleting places would cascade them away)
  conflict: 'DO UPDATE SET level = EXCLUDED.level, name = EXCLUDED.name, since = EXCLUDED.since, geometry = EXCLUDED.geometry, data = EXCLUDED.data',
}, places1.map((p) => [
  q(p.id), q(p.subproject), '1', qOrNull(p.name), intOrNull(p.since),
  geomOrNull(p.geometry), jsonbOrNull(p.data),
]))

emitChunked('places level 2 (apf2: tpop)', {
  table: 'places',
  cols: ['place_id', 'parent_id', 'subproject_id', 'level', 'name', 'since', 'relevant_for_reports', 'geometry', 'data'],
  pk: 'place_id',
  conflict: 'DO UPDATE SET level = EXCLUDED.level, name = EXCLUDED.name, since = EXCLUDED.since, relevant_for_reports = EXCLUDED.relevant_for_reports, geometry = EXCLUDED.geometry, data = EXCLUDED.data',
}, places2.map((p) => [
  q(p.id), q(p.parent), q(p.subproject), '2', qOrNull(p.name), intOrNull(p.since),
  boolOrNull(p.relevant), geomOrNull(p.geometry), jsonbOrNull(p.data),
]))

// ---- historized versions (for reports of past years) ----------------------
// Places and subprojects carry no date, so their state for a past report
// year comes from historization: apf2's ap/pop/tpop_history tables hold one
// snapshot per (year, row), usually for the years in which a report was
// written. Each snapshot becomes a version dated Dec 31 of its year; a
// report for year Y reads the last version historized before the end of Y.
// Only years with historizations exist as report years — plus the current
// one, which the live rows cover (their trigger-maintained sys_period takes
// over at the start of the generating year). Nothing is synthesized: rows
// without historizations have no past.
const genYear = new Date().getUTCFullYear()
const rangeEnd = `${genYear}-01-01 12:00:00+00`
const versionBound = (year) => `${year}-12-31 12:00:00+00`

/** the data jsonb of a historization snapshot */
const historyData = (history, level) =>
  level === 1
    ? buildData([
        ['status', werteText('popStatus', history.status)],
        ['status_unklar', history.status_unklar],
        ['status_unklar_begruendung', history.status_unklar_begruendung],
      ])
    : buildData([
        ['status', werteText('popStatus', history.status)],
        ['status_unklar', history.status_unklar],
        ['status_unklar_grund', history.status_unklar_grund],
        ['apber_relevant_grund', werteText('apberRelevantGrund', history.apber_relevant_grund)],
      ])

/** the [from, data, relevant] versions of a place from its real historizations */
const placeVersions = (place) =>
  (place.histories ?? []).map((history) => [
    versionBound(history.year),
    historyData(history, place.level),
    history.apber_relevant ?? null,
  ])

const historyYears = new Set()

const placeHistoryRows = []
for (const place of [...places1, ...places2]) {
  const versions = placeVersions(place).filter(
    // versions beyond the historized era would overlap the live rows' (and
    // partman's) periods — the live row already covers those years
    ([lower]) => parseInt(lower.slice(0, 4), 10) < genYear,
  )
  // a version runs from its own historization date to the next one's
  versions.forEach(([lower, versionData, relevant], i) => {
    historyYears.add(parseInt(lower.slice(0, 4), 10))
    const upper = i + 1 < versions.length ? versions[i + 1][0] : rangeEnd
    placeHistoryRows.push([
      q(place.id), qOrNull(place.parent), q(place.subproject),
      String(place.level), qOrNull(place.name), intOrNull(place.since),
      place.level === 2 ? boolOrNull(relevant) : 'null',
      jsonbOrNull(versionData),
      q(lower), q(lower), `tstzrange('${lower}', '${upper}')`,
    ])
  })
}

const subprojectHistoryRows = []
data.arts.forEach((art) => {
  const histories = (art.ap.histories ?? [])
    .filter((h) => h.year < genYear)
    .sort((a, b) => a.year - b.year)
  histories.forEach((history, i) => {
    const lower = versionBound(history.year)
    historyYears.add(history.year)
    const upper =
      i + 1 < histories.length ? versionBound(histories[i + 1].year) : rangeEnd
    subprojectHistoryRows.push([
      q(subprojectId(art.ap.id)), q(PROJECT_ID), q(art.taxonomie.artname),
      intOrNull(history.start_jahr),
      jsonbOrNull(
        buildData([
          ['bearbeitung', werteText('apBearbstand', history.bearbeitung)],
          ['umsetzung', werteText('apUmsetzung', history.umsetzung)],
        ]),
      ),
      q(lower), q(lower), `tstzrange('${lower}', '${upper}')`,
    ])
  })
})

emit('-- yearly partitions the historized versions live in (before inserting)')
for (const year of [...historyYears].sort((a, b) => a - b)) {
  for (const table of ['places_history', 'subprojects_history']) {
    emit(
      `CREATE TABLE IF NOT EXISTS ${table}_p${year} PARTITION OF ${table} FOR VALUES FROM ('${year}-01-01') TO ('${year + 1}-01-01');`,
    )
  }
}

emit('-- the deletes below need a replica identity on every partition (the db')
emit('-- publishes deletes for electric); history tables have no primary key')
for (const table of ['places_history', 'subprojects_history']) {
  emit(`DO $$`)
  emit(`DECLARE r record;`)
  emit(`BEGIN`)
  emit(`  FOR r IN SELECT inhrelid FROM pg_inherits WHERE inhparent = '${table}'::regclass LOOP`)
  emit(`    EXECUTE format('ALTER TABLE %s REPLICA IDENTITY FULL', r.inhrelid::regclass);`)
  emit(`  END LOOP;`)
  emit(`END $$;`)
}

emit('-- historized versions of subprojects (apf2: ap_history snapshots)')
emit(`DELETE FROM subprojects_history WHERE ${seededScope('subproject_id')};`)
emit(`-- subprojects_history (${subprojectHistoryRows.length} rows)`)
if (subprojectHistoryRows.length) {
  emit(`INSERT INTO subprojects_history(subproject_id, project_id, name, start_year, data, created_at, updated_at, sys_period) values`)
  emit(subprojectHistoryRows.map((r) => `  (${r.join(', ')})`).join(',\n') + ';')
}

emit('-- historized versions of places (apf2: pop/tpop_history snapshots)')
emit(`DELETE FROM places_history WHERE ${seededScope('subproject_id')};`)
emit(`-- places_history (${placeHistoryRows.length} rows)`)
for (let i = 0; i < placeHistoryRows.length; i += 500) {
  const chunk = placeHistoryRows.slice(i, i + 500)
  emit(`INSERT INTO places_history(place_id, parent_id, subproject_id, level, name, since, relevant_for_reports, data, created_at, updated_at, sys_period) values`)
  emit(chunk.map((r) => `  (${r.join(', ')})`).join(',\n') + ';')
}
if (!placeHistoryRows.length) emit('-- (no historizations in the source dump)')

emitChunked('checks (apf2: tpopkontr; presented as the table views Feld-Kontrollen and Freiwilligen-Kontrollen)', {
  table: 'checks',
  cols: ['check_id', 'place_id', 'date', 'data'],
  pk: 'check_id',
}, checks.map((c) => [q(c.id), q(c.place), qOrNull(c.date), jsonbOrNull({ ...c.data, ...c.sourceOrder })]))

// Duplicate inserts are suppressed while syncing. On reimport, restore only
// the source metadata on existing checks still carrying the imported date.
if (applyLater) {
  for (let i = 0; i < checks.length; i += 500) {
    const values = checks.slice(i, i + 500).map((c) =>
      `(${q(c.id)}::uuid, ${q(c.place)}::uuid, ${qOrNull(c.date)}::date, ${jsonbOrNull(c.sourceOrder)})`,
    )
    emit(`UPDATE checks c SET data = v.source_order || coalesce(c.data, '{}'::jsonb)`)
    emit(`FROM (VALUES ${values.join(',\n')}) AS v(id, place_id, date, source_order)`)
    emit(`WHERE c.check_id = v.id AND c.place_id = v.place_id AND c.date IS NOT DISTINCT FROM v.date`)
    emit(`  AND NOT (coalesce(c.data, '{}'::jsonb) ?& ARRAY['apflora_jahr', 'apflora_datum']);`)
  }
}

emit('-- actions are re-created so corrected dates (jahr vs datum conflicts) reach existing databases')
emit(`DELETE FROM actions WHERE place_id IN (SELECT place_id FROM places WHERE ${seededScope('subproject_id')});`)
emitChunked('actions (apf2: tpopmassn)', {
  table: 'actions',
  cols: ['action_id', 'place_id', 'date', 'data'],
  pk: 'action_id',
}, actions.map((a) => [q(a.id), q(a.place), qOrNull(a.date), jsonbOrNull(a.data)]))

emitChunked('check_reports (apf2: popber/tpopber)', {
  table: 'check_reports',
  cols: ['place_check_report_id', 'place_id', 'year', 'data'],
  pk: 'place_check_report_id',
}, checkReports.map((r) => [q(r.id), q(r.place), intOrNull(r.year), jsonbOrNull(r.data)]))

// apber prose fields that map to our subproject_reports data jsonb;
// beurteilung is the ap_erfkrit_werte code -> text, and apf2's
// massnahmen_planung_vs_ausfuehrung maps to our vergleich_ausfuehrung_planung
/** beurteilungsskala rows from erfkrit (Erfolgskriterien), sorted by the
 *  ap_erfkrit_werte sort — one {erfolg, kriterien} pair per rating level */
const beurteilungsskalaRows = (art) => {
  const rows = (art.ap.erfkrit ?? [])
    .map((e) => ({
      erfolg: werteText('apErfkrit', e.erfolg),
      kriterien: e.kriterien,
      sort: parseInt(
        data.werte.apErfkrit?.find(
          (w) => parseInt(w.code, 10) === e.erfolg,
        )?.sort ?? '99',
        10,
      ),
    }))
    .filter((e) => e.erfolg != null && e.kriterien != null)
    .sort((a, b) => a.sort - b.sort)
  return rows.length ? rows : null
}

const apberData = (bericht) => {
  const fields = {
    situation: bericht.situation,
    vergleich_vorjahr_gesamtziel: bericht.vergleich_vorjahr_gesamtziel,
    beurteilung: bericht.beurteilung_text,
    apber_analyse: bericht.apber_analyse,
    konsequenzen_umsetzung: bericht.konsequenzen_umsetzung,
    konsequenzen_erfolgskontrolle: bericht.konsequenzen_erfolgskontrolle,
    biotope_neue: bericht.biotope_neue,
    biotope_optimieren: bericht.biotope_optimieren,
    massnahmen_optimieren: bericht.massnahmen_optimieren,
    wirkung_auf_art: bericht.wirkung_auf_art,
    massnahmen_ap_bearb: bericht.massnahmen_ap_bearb,
    vergleich_ausfuehrung_planung: bericht.massnahmen_planung_vs_ausfuehrung,
  }
  return buildData(Object.entries(fields))
}

emit('-- subproject_reports are re-created so apber data replaces hand-written or empty rows')
emit(`DELETE FROM subproject_reports WHERE ${seededScope('subproject_id')};`)
emitChunked('subproject_reports (apf2: apber)', {
  table: 'subproject_reports',
  cols: ['subproject_report_id', 'subproject_id', 'year', 'data'],
  pk: 'subproject_report_id',
}, data.arts.flatMap((art) => {
  return (art.ap.berichte ?? []).map((bericht) => ({
    id: apf2Id(bericht.id),
    subproject: subprojectId(art.ap.id),
    year: bericht.jahr,
    data: (() => {
    const data = apberData(bericht)
    const skala = beurteilungsskalaRows(art)
    if (skala && data) data.beurteilungsskala = skala
    return data
  })(),
  }))
}).map((r) => [
  q(r.id), q(r.subproject), intOrNull(r.year), jsonbOrNull(r.data),
]))

emit('-- goals (apf2: ziel) — delete-first so re-seeds replace edited rows')
emit(`DELETE FROM goals WHERE ${seededScope('subproject_id')};`)
emitChunked('goals (apf2: ziel)', {
  table: 'goals',
  cols: ['goal_id', 'subproject_id', 'year', 'name', 'data'],
  pk: 'goal_id',
}, data.arts.flatMap((art) => {
  return (art.ap.ziele ?? []).map((ziel) => ({
    id: apf2Id(ziel.id),
    subproject: subprojectId(art.ap.id),
    year: ziel.jahr,
    name: ziel.bezeichnung,
    data: buildData([
      ['typ', werteText('zielTyp', ziel.typ)],
      ['erreichung', ziel.erreichung],
      ['bemerkungen', ziel.bemerkungen],
    ]),
  }))
}).map((r) => [
  q(r.id), q(r.subproject), intOrNull(r.year), qOrNull(r.name), jsonbOrNull(r.data),
]))

emitChunked('action_reports (apf2: tpopmassnber)', {
  table: 'action_reports',
  cols: ['place_action_report_id', 'place_id', 'year', 'data'],
  pk: 'place_action_report_id',
}, actionReports.map((r) => [q(r.id), q(r.place), intOrNull(r.year), jsonbOrNull(r.data)]))

// check_taxa need the taxon id, resolved per art through the seeded taxonomy
const checkTaxaCount = [...checkTaxaByArt.values()].reduce((s, r) => s + r.length, 0)
emit(`-- check taxa (apf2: tpopkontrzaehl) (${checkTaxaCount} rows)`)
for (const [artIndex, rows] of checkTaxaByArt) {
  const art = data.arts[artIndex]
  emit(`INSERT INTO check_taxa(check_taxon_id, check_id, taxon_id, unit_id, quantity_numeric, data, label)`)
  emit(
    `  SELECT v.check_taxon_id, v.check_id, t.taxon_id, v.unit_id, v.quantity_numeric, v.data,`,
  )
  emit(
    `    coalesce(u.name, '(keine Einheit)') || ': ' || coalesce(v.quantity_numeric::text, '(keine Anzahl)')`,
  )
  emit(
    `  FROM (VALUES ${rows
      .map((r) => `(${q(r.id)}::uuid, ${q(r.check)}::uuid, ${r.unit ? q(r.unit) : 'null'}::uuid, ${numOrNull(r.quantity)}::double precision, ${jsonbOrNull(r.data)}::jsonb)`)
      .join(', ')}) AS v(check_taxon_id, check_id, unit_id, quantity_numeric, data)`,
  )
  emit(
    `  CROSS JOIN (SELECT t2.taxon_id FROM taxa t2 JOIN taxonomies USING (taxonomy_id) WHERE t2.id_in_source = ${q(art.taxonomie.taxid)} AND taxonomies.name = ${q(art.taxonomie.taxonomie_name ?? TAXONOMY_NAME)} AND taxonomies.project_id = ${q(PROJECT_ID)} LIMIT 1) t`,
  )
  emit(`  JOIN checks c ON c.check_id = v.check_id`)
  emit(`  JOIN places p ON p.place_id = c.place_id`)
  emit(`  JOIN subprojects s ON s.subproject_id = p.subproject_id AND s.project_id = ${q(PROJECT_ID)}`)
  emit(
    `  LEFT JOIN units u ON u.unit_id = v.unit_id AND u.project_id = ${q(PROJECT_ID)}`,
  )
  emit(`  ON CONFLICT (check_taxon_id) DO NOTHING;`)
}

emit('-- observations are re-created so changed assignments reach existing databases')
emit(`DELETE FROM observation_imports WHERE ${seededScope('subproject_id')};`)
emitChunked('observation_imports (apf2: beob, one per art and quelle)', {
  table: 'observation_imports',
  cols: ['observation_import_id', 'subproject_id', 'id_field', 'inserted_count', 'label_creation', 'name'],
  pk: 'observation_import_id',
}, observationImports.map((i) => [
  q(i.id), q(i.subproject), qOrNull(i.idField), intOrNull(i.insertedCount),
  jsonbOrNull(observationLabelCreation), q(i.name),
]))
emitChunked('observations (apf2: beob; geometry from apf2 geom_point, assignment from tpop_id, absences from absenz)', {
  table: 'observations',
  cols: ['observation_id', 'observation_import_id', 'place_id', 'not_to_assign', 'absence', 'comment', 'data', 'id_in_source', 'geometry', 'label'],
  pk: 'observation_id',
}, observations.map((o) => [
  q(o.id), q(o.importId), qOrNull(o.place), boolOrNull(o.notToAssign), boolOrNull(o.absence),
  qOrNull(o.comment), jsonbOrNull(o.data), qOrNull(o.idInSource), geomOrNull(o.geometry), qOrNull(o.label),
]))

emit('-- refresh labels of existing rows (the inserts above conflict-do-nothing,')
emit('-- and the label triggers skip while electric.syncing is set). Only rows')
emit('-- whose label differs: the updated_at trigger would otherwise change')
emit('-- every row, and the versioning trigger archive a version of each')
const placeLabelSql = `ps_place_label(
    coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = projects.project_id AND pl.level = places.level ORDER BY pl.place_level_id LIMIT 1), projects.places_label_recipe),
    projects.places_label_by, places.place_id, places.level, places.name, places.since, places.until, places.data)`
emit(`UPDATE places SET label =`)
emit(`  ${placeLabelSql}`)
emit(
  `  FROM projects WHERE projects.project_id = ${q(PROJECT_ID)} AND ${seededScope('places.subproject_id')}`,
)
emit(`    AND places.label IS DISTINCT FROM (${placeLabelSql});`)
const checkTaxonLabelSql = `coalesce((SELECT u.name FROM units u WHERE u.unit_id = ct.unit_id AND u.project_id = ${q(PROJECT_ID)}), '(keine Einheit)') || ': ' || coalesce(ct.quantity_numeric::text, '(keine Anzahl)')`
emit(`UPDATE check_taxa ct SET label =`)
emit(`  ${checkTaxonLabelSql}`)
emit(
  `WHERE ct.check_id IN (SELECT c.check_id FROM checks c JOIN places pl ON pl.place_id = c.place_id WHERE ${seededScope('pl.subproject_id')})`,
)
emit(`  AND ct.label IS DISTINCT FROM ${checkTaxonLabelSql};`)

emit('-- fail loudly if the seeded data is incomplete')
emit(`DO $$`)
emit(`DECLARE`)
emit(`  expected constant integer := ${places1.length + places2.length};`)
emit(`  got integer;`)
emit(`BEGIN`)
emit(
  `  SELECT count(*) INTO got FROM places WHERE ${seededScope('subproject_id')};`,
)
emit(`  IF got <> expected THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % places, got %', expected, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM places_history WHERE ${seededScope('subproject_id')};`)
emit(`  IF got <> ${placeHistoryRows.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % places_history rows, got %', ${placeHistoryRows.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM checks c JOIN places p USING (place_id) WHERE ${seededScope('p.subproject_id')};`)
emit(`  IF got <> ${checks.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % checks, got %', ${checks.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM actions a JOIN places p USING (place_id) WHERE ${seededScope('p.subproject_id')};`)
emit(`  IF got <> ${actions.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % actions, got %', ${actions.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM check_reports r JOIN places p USING (place_id) WHERE ${seededScope('p.subproject_id')};`)
emit(`  IF got <> ${checkReports.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % check_reports, got %', ${checkReports.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM action_reports r JOIN places p USING (place_id) WHERE ${seededScope('p.subproject_id')};`)
emit(`  IF got <> ${actionReports.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % action_reports, got %', ${actionReports.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM goals WHERE ${seededScope('subproject_id')};`)
emit(`  IF got <> ${data.arts.reduce((s2, art) => s2 + (art.ap.ziele?.length ?? 0), 0)} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % goals, got %', ${data.arts.reduce((s2, art) => s2 + (art.ap.ziele?.length ?? 0), 0)}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM subproject_reports WHERE ${seededScope('subproject_id')};`)
emit(`  IF got <> ${data.arts.reduce((s2, art) => s2 + (art.ap.berichte?.length ?? 0), 0)} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % subproject_reports, got %', ${data.arts.reduce((s2, art) => s2 + (art.ap.berichte?.length ?? 0), 0)}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM check_taxa ct JOIN checks c USING (check_id) JOIN places p USING (place_id) WHERE ${seededScope('p.subproject_id')};`)
emit(`  IF got <> ${checkTaxaCount} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % check_taxa, got %', ${checkTaxaCount}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM subproject_taxa st JOIN subprojects s USING (subproject_id) WHERE ${seededScope('st.subproject_id')};`)
emit(`  IF got <> ${data.arts.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % subproject_taxa (DB-TAXREF taxa missing?), got %', ${data.arts.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM observation_imports WHERE ${seededScope('subproject_id')};`)
emit(`  IF got <> ${observationImports.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % observation_imports, got %', ${observationImports.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM observations o JOIN observation_imports oi USING (observation_import_id) JOIN subprojects s ON oi.subproject_id = s.subproject_id WHERE ${seededScope('s.subproject_id')};`)
emit(`  IF got <> ${observations.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % observations, got %', ${observations.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM vector_layers WHERE project_id = ${q(PROJECT_ID)} AND name IN (${ownVectorLayerNames()});`)
emit(`  IF got <> ${ownVectorLayerDefs.length} THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: expected % own vector layers, got %', ${ownVectorLayerDefs.length}, got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM vector_layers vl`)
emit(`  WHERE vl.project_id = ${q(PROJECT_ID)} AND vl.name IN (${ownVectorLayerNames()})`)
emit(`    AND NOT EXISTS (SELECT 1 FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id);`)
emit(`  IF got <> 0 THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: % own vector layers without a display', got;`)
emit(`  END IF;`)
emit(`  SELECT count(*) INTO got FROM vector_layers vl`)
emit(`  WHERE vl.project_id = ${q(PROJECT_ID)} AND vl.name IN (${ownVectorLayerNames()})`)
emit(`    AND NOT EXISTS (SELECT 1 FROM layer_presentations lp WHERE lp.vector_layer_id = vl.vector_layer_id);`)
emit(`  IF got <> 0 THEN`)
emit(`    RAISE EXCEPTION 'apflora seed: % own vector layers without a presentation', got;`)
emit(`  END IF;`)
emit(`END $$;`)

if (target.private) {
  emit('-- charts, report fields and the report design')
  emit(companionSql)

  emit('-- the owner: a directory row and the own role, and both down to every')
  emit('-- subproject and place. That is what projects_insert_owner_trigger and')
  emit('-- the role cascade write (both skip while electric.syncing is set) — the')
  emit('-- statements of scripts/import-apflora.mjs. Only the account owner gets')
  emit('-- own: a re-run adds the roles of new species and must not raise')
  emit('-- anyone the owner added since')
  emit(`INSERT INTO project_users(project_id, email, auth_user_id)`)
  emit(`  SELECT ${q(PROJECT_ID)}, coalesce(a.email, u.email), a.user_id`)
  emit(`  FROM projects p`)
  emit(`  JOIN accounts a ON a.account_id = p.account_id`)
  emit(`  LEFT JOIN users u ON u.user_id = a.user_id`)
  emit(`  WHERE p.project_id = ${q(PROJECT_ID)} AND a.user_id IS NOT NULL AND coalesce(a.email, u.email) IS NOT NULL`)
  emit(`ON CONFLICT (project_id, email) DO UPDATE SET auth_user_id = EXCLUDED.auth_user_id;`)
  emit(`INSERT INTO project_roles(project_id, project_user_id, role, label)`)
  emit(`  SELECT ${q(PROJECT_ID)}, pu.project_user_id, 'own', roles_label(pu.project_user_id, 'own'::user_roles_enum)`)
  emit(`  FROM project_users pu`)
  emit(`  WHERE pu.project_id = ${q(PROJECT_ID)} AND lower(pu.email) = ${q(ownerEmail)}`)
  emit(`ON CONFLICT (project_user_id, project_id) DO NOTHING;`)
  emit(`INSERT INTO subproject_roles(subproject_id, project_user_id, role, label)`)
  emit(`  SELECT s.subproject_id, pr.project_user_id, pr.role, roles_label(pr.project_user_id, pr.role)`)
  emit(`  FROM project_roles pr`)
  emit(`  JOIN subprojects s ON s.project_id = pr.project_id`)
  emit(`  WHERE pr.project_id = ${q(PROJECT_ID)} AND pr.role NOT IN ('read-specific', 'write-specific')`)
  emit(`ON CONFLICT (project_user_id, subproject_id) DO UPDATE SET role = EXCLUDED.role, label = EXCLUDED.label;`)
  emit(`INSERT INTO place_roles(place_id, project_user_id, role, label)`)
  emit(`  SELECT p.place_id, pr.project_user_id, pr.role, roles_label(pr.project_user_id, pr.role)`)
  emit(`  FROM project_roles pr`)
  emit(`  JOIN subprojects s ON s.project_id = pr.project_id`)
  emit(`  JOIN places p ON p.subproject_id = s.subproject_id`)
  emit(`  WHERE pr.project_id = ${q(PROJECT_ID)} AND pr.role NOT IN ('read-specific', 'write-specific')`)
  emit(`ON CONFLICT (project_user_id, place_id) DO UPDATE SET role = EXCLUDED.role, label = EXCLUDED.label;`)

  emit('-- fail loudly if the owner did not get their role')
  emit(`DO $$`)
  emit(`DECLARE`)
  emit(`  got integer;`)
  emit(`BEGIN`)
  emit(`  SELECT count(*) INTO got FROM project_roles pr JOIN project_users pu USING (project_user_id)`)
  emit(`  WHERE pr.project_id = ${q(PROJECT_ID)} AND pr.role = 'own' AND lower(pu.email) = ${q(ownerEmail)};`)
  emit(`  IF got <> 1 THEN`)
  emit(`    RAISE EXCEPTION 'apflora seed: expected the own role of the owner %, got % rows', ${q(ownerEmail)}, got;`)
  emit(`  END IF;`)
  emit(`END $$;`)
}

emit('COMMIT;')
emit('')

const valueUpgradeSql = []
for (const [key, , werteKey, only] of listDefs) {
  const entries = data.werte[werteKey].filter((w) => !only || only.includes(w.text))
  for (const w of entries) {
    valueUpgradeSql.push(
      `  (${q(listValueId(key, w.text))}::uuid, ${intOrNull(w.sort)}::integer, ${boolOrNull(w.historic)}::boolean)`,
    )
  }
}
const methodUpgradeSql = [...checkTaxaByArt.values()].flat()
  .filter((row) => row.data?.methode != null)
  .map((row) => `  (${q(row.id)}::uuid, ${q(row.data.methode)}::text)`)
const reportFieldId = derivedId('companion', 'c1000000-0000-4000-8000-00000000f016')
const upgrade = [
  ...(valueUpgradeSql.length ? [
  '-- Upgrade only untouched imported options; leave designer edits intact.',
  `UPDATE list_values lv SET sort = v.sort, obsolete = v.obsolete`,
  `FROM (VALUES\n${valueUpgradeSql.join(',\n')}\n) v(id, sort, obsolete)`,
  `WHERE lv.list_value_id = v.id AND lv.sort IS NULL AND lv.updated_at = lv.created_at`,
  `  AND EXISTS (SELECT 1 FROM lists l WHERE l.list_id = lv.list_id AND l.project_id = ${q(PROJECT_ID)})`,
  `  AND (lv.sort IS DISTINCT FROM v.sort OR lv.obsolete IS DISTINCT FROM v.obsolete);`,
  ] : []),
  ...(methodUpgradeSql.length ? [
    '-- Restore counting methods only on untouched imported counts without one.',
    `UPDATE check_taxa ct SET data = coalesce(ct.data, '{}'::jsonb) || jsonb_build_object('methode', v.methode)`,
    `FROM (VALUES\n${methodUpgradeSql.join(',\n')}\n) v(id, methode)`,
    `WHERE ct.check_taxon_id = v.id AND ct.updated_at = ct.created_at`,
    `  AND EXISTS (SELECT 1 FROM checks c JOIN places p ON p.place_id = c.place_id JOIN subprojects s ON s.subproject_id = p.subproject_id WHERE c.check_id = ct.check_id AND s.project_id = ${q(PROJECT_ID)})`,
    `  AND NOT coalesce(ct.data ? 'methode', false);`,
  ] : []),
  ...(target.private ? [
    '-- Connect the unmodified imported report assessment field to its list.',
    `UPDATE fields SET list_id = ${q(listId('erfkrit'))}, widget_type_id = ${q(WIDGET.optionsFew)}`,
    `WHERE field_id = ${q(reportFieldId)} AND project_id = ${q(PROJECT_ID)}`,
    `  AND list_id IS NULL AND widget_type_id = ${q(WIDGET.textarea)} AND updated_at = created_at;`,
  ] : []),
]
const result = configurationOnly ? [
  'BEGIN;',
  `SET LOCAL electric.syncing TO 'true';`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM projects WHERE project_id = ${q(PROJECT_ID)}) THEN RAISE EXCEPTION 'apflora_migrated does not exist'; END IF; END $$;`,
  `DO $$ BEGIN IF EXISTS (SELECT 1 FROM lists l JOIN (VALUES ${listsToInsert.map(([key, name]) => `(${q(listId(key))}::uuid, ${q(name)}::text)`).join(', ')}) v(id, name) ON l.name = v.name AND l.list_id <> v.id WHERE l.project_id = ${q(PROJECT_ID)}) THEN RAISE EXCEPTION 'apflora upgrade: a different list already uses an imported list name'; END IF; END $$;`,
  ...[
    ['check_taxa', 2, 'methode'],
    ['goals', null, 'typ'],
  ].map(([table, level, name]) =>
    `DO $$ BEGIN IF EXISTS (SELECT 1 FROM fields WHERE project_id = ${q(PROJECT_ID)} AND table_name = ${q(table)} AND level IS NOT DISTINCT FROM ${level === null ? 'null' : level} AND name = ${q(name)} AND field_id <> ${q(fieldId(table, level, name))}) THEN RAISE EXCEPTION 'apflora upgrade: a different field already uses %.%', ${q(table)}, ${q(name)}; END IF; END $$;`,
  ),
  ...out.slice(listsStart, listsEnd),
  ...out.slice(fieldsStart, fieldsEnd),
  ...upgrade,
  'COMMIT;',
  '',
] : [...out.slice(0, -2), ...upgrade, 'COMMIT;', '']
writeFileSync(sqlPath, result.join('\n'))
if (observationsWithoutSourceId) {
  console.warn(`${observationsWithoutSourceId} observation${observationsWithoutSourceId === 1 ? ' has' : 's have'} no source ID; they are retained but cannot be matched by source ID on subsequent updates.`)
}
console.log(`Written: ${sqlPath}`)
console.log(`Project: ${target.name} (${PROJECT_ID})${target.private ? ` — private, owner ${ownerEmail}` : ''}`)
console.log(
  `Rows: ${places1.length} places L1, ${places2.length} places L2, ${checks.length} checks, ${actions.length} actions, ${checkReports.length} check_reports, ${actionReports.length} action_reports, ${placeHistoryRows.length} places_history, ${checkTaxaCount} check_taxa, ${observations.length} observations (${observationImports.length} imports), ${fieldDefs.length} fields`,
)
