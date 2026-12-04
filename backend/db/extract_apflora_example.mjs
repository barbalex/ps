#!/usr/bin/env node
// Extracts data from a local apf2 database dump into JSON for
// generate_apflora_example_sql.mjs.
// Run from the project root: node backend/db/extract_apflora_example.mjs
//
// Scope (APF2_SCOPE):
//   example    — the example species (Abies alba), written to
//                seed-data/apflora/apf2-example.json
//   single:<A> — only the art named <A> (apf2 artname), e.g.
//                APF2_SCOPE=single:Abies alba Mill.
//   report:<J> — every art with an apber (AP-Bericht) for year <J>, e.g.
//                APF2_SCOPE=report:2025 — the arts of apflora's yearly report
//   all        — every art in the dump
// Override the output file with APF2_OUT (default depends on scope).
//
// Source dump: custom-format pg_dump of the apf2 backend-dev database.
// Default path assumes apf2 is checked out next to this repo;
// override with APF2_DUMP=/path/to/apflora.backup.

import { spawn, spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { tmpdir } from 'os'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..', '..')

const dumpPath =
  process.env.APF2_DUMP ??
  join(projectRoot, '..', 'apf2', 'backend-dev', 'db', 'apflora.backup')
const scope = process.env.APF2_SCOPE ?? 'example'
const scopeSlug = scope
  .replaceAll(':', '_')
  .replaceAll(' ', '_')
  .replaceAll('.', '')
const outPath =
  process.env.APF2_OUT ??
  join(
    projectRoot,
    'seed-data',
    'apflora',
    scope === 'example' ? 'apf2-example.json' : `apf2-${scopeSlug}.json`,
  )

// resolved by artname, not by (unstable) uuid.
// The three example species — small enough to keep the seed (and thus the
// live database and the Electric shape streams) fast; use APF2_SCOPE=all
// for the full dataset on a dev database
const ARTNAMES = [
  'Abies alba Mill.',
  'Aldrovanda vesiculosa L.',
  'Pulsatilla vulgaris Mill.',
]
// apf2's chart functions include Freiwilligen-Kontrollen in the counts,
// so they are imported too (their typ field lets the UI filter them)
const KONTROLL_TYPEN = ['Ausgangszustand', 'Kontrolle', 'Freiwilligen-Kontrolle']

if (!existsSync(dumpPath)) {
  console.error(`Dump not found: ${dumpPath}`)
  console.error('Set APF2_DUMP to the apflora.backup path (pg_dump -Fc format).')
  process.exit(1)
}

const tmpDir = mkdtempSync(join(tmpdir(), 'ps-apf2-extract-'))

const restoreTable = (table) => {
  const tmpFile = join(tmpDir, `${table}.sql`)
  const { stderr, status } = spawnSync(
    'pg_restore',
    ['--data-only', `--table=${table}`, '-f', tmpFile, dumpPath],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
  if (status !== 0) {
    console.error(`pg_restore failed for ${table}:\n${stderr}`)
    process.exit(1)
  }
  return readFileSync(tmpFile, 'utf8')
}

// Parses one COPY text-format line: tab-separated fields,
// \N as a whole field = NULL, \\ \n \r \t backslash escapes within fields.
const parseCopyLine = (line) => {
  const fields = []
  let field = ''
  let nullField = false
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      const next = line[i + 1]
      if (next === '\\') field += '\\'
      else if (next === 'n') field += '\n'
      else if (next === 'r') field += '\r'
      else if (next === 't') field += '\t'
      else if (next === 'N') {
        if (field === '') nullField = true
        else field += 'N'
      } else field += next ?? ''
      i += 2
    } else if (ch === '\t') {
      fields.push(nullField ? null : field)
      field = ''
      nullField = false
      i += 1
    } else {
      field += ch
      nullField = false
      i += 1
    }
  }
  fields.push(nullField ? null : field)
  return fields
}

const parseCopy = (text) => {
  const lines = text.split('\n')
  let columns = null
  const rows = []
  for (const line of lines) {
    if (!columns) {
      const match = line.match(/^COPY [^(]+\(([^)]*)\) FROM stdin;$/)
      if (match) columns = match[1].split(',').map((c) => c.trim())
      continue
    }
    if (line === '\\.') break
    const fields = parseCopyLine(line)
    if (fields.length !== columns.length) {
      throw new Error(
        `Row has ${fields.length} fields, expected ${columns.length}: ${JSON.stringify(fields.slice(0, 5))}`,
      )
    }
    const obj = {}
    columns.forEach((c, idx) => {
      obj[c] = fields[idx]
    })
    rows.push(obj)
  }
  return rows
}

const readTable = (table) => {
  const rows = parseCopy(restoreTable(table))
  console.log(`${table}: ${rows.length} rows`)
  return rows
}

// like readTable, but streams pg_restore's output line by line instead of
// reading it into one string — for tables whose COPY data is gigabytes
// (beob is ~1.3 GB). onRow receives each parsed row; rows it does not keep
// are garbage collected as the stream advances.
// Lines are split on \n only (NOT via readline): COPY does not escape
// U+2028/U+2029 line separators inside field values, and JS readline
// treats them as line terminators, splitting such rows apart
const streamTable = async (table, onRow) => {
  const proc = spawn(
    'pg_restore',
    ['--data-only', `--table=${table}`, '-f', '-', dumpPath],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let columns = null
  let done = false
  let pending = ''
  const handleLine = (line) => {
    if (!columns) {
      const match = line.match(/^COPY [^(]+\(([^)]*)\) FROM stdin;$/)
      if (match) columns = match[1].split(',').map((c) => c.trim())
      return
    }
    if (line === '\\.') {
      done = true
      return
    }
    const fields = parseCopyLine(line)
    if (fields.length !== columns.length) {
      throw new Error(
        `${table}: row has ${fields.length} fields, expected ${columns.length}: ${JSON.stringify(fields.slice(0, 5))}`,
      )
    }
    const row = {}
    columns.forEach((c, idx) => {
      row[c] = fields[idx]
    })
    onRow(row)
  }
  proc.stdout.setEncoding('utf8')
  for await (const chunk of proc.stdout) {
    pending += chunk
    let nl
    while ((nl = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, nl)
      pending = pending.slice(nl + 1)
      if (!done) handleLine(line)
    }
  }
  if (!done && pending) handleLine(pending)
  await new Promise((resolve, reject) => {
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`pg_restore exited with ${code}`)),
    )
    proc.stdout.on('error', reject)
  })
}

// hex EWKB point (optionally with SRID) -> GeoJSON Point
const ewkbToPoint = (hex) => {
  if (!hex) return null
  const buf = Buffer.from(hex, 'hex')
  if (buf[0] !== 1) throw new Error(`Only little-endian EWKB supported: ${hex}`)
  const type = buf.readUInt32LE(1)
  const geomType = type & 0x0fffffff
  if (geomType !== 1) throw new Error(`Only Point geometry supported, got type ${geomType}`)
  let offset = 5
  if (type & 0x20000000) offset += 4 // skip SRID (always 4326 in apf2)
  return {
    type: 'Point',
    coordinates: [buf.readDoubleLE(offset), buf.readDoubleLE(offset + 8)],
  }
}

const asInt = (v) => (v === null || v === undefined || v === '' ? null : parseInt(v, 10))
const asFloat = (v) => (v === null || v === undefined || v === '' ? null : parseFloat(v))
const asBool = (v) => {
  if (v === null || v === undefined || v === '') return null
  if (v === 't' || v === 'true') return true
  if (v === 'f' || v === 'false') return false
  throw new Error(`Not a boolean: ${v}`)
}

const data = {
  meta: {
    extractedAt: new Date().toISOString(),
    source: 'apf2 backend-dev dump (apflora.backup)',
    scope,
    artnameFilter:
      scope === 'example' ? ARTNAMES
      : scope.startsWith('single:') ? [scope.slice('single:'.length)]
      : null,
    kontrollTypen: KONTROLL_TYPEN,
  },
  werte: {},
  adressen: [],
  arts: [],
}

// value lists (code -> text), for building ps lists and readable data
const werteTables = {
  typ: 'tpopkontr_typ_werte',
  entwicklung: 'tpop_entwicklung_werte',
  idbiotuebereinst: 'tpopkontr_idbiotuebereinst_werte',
  einheit: 'tpopkontrzaehl_einheit_werte',
  methode: 'tpopkontrzaehl_methode_werte',
  massnTyp: 'tpopmassn_typ_werte',
  massnErfbeurt: 'tpopmassn_erfbeurt_werte',
  ekzaehleinheit: 'ekzaehleinheit',
  apErfkrit: 'ap_erfkrit_werte',
  apErfbeurtkrit: 'ap_erfbeurtkrit_werte',
  ekAbrechnungstyp: 'ek_abrechnungstyp_werte',
  zielTyp: 'ziel_typ_werte',
  popStatus: 'pop_status_werte',
  apberRelevantGrund: 'tpop_apberrelevant_grund_werte',
  apBearbstand: 'ap_bearbstand_werte',
  apUmsetzung: 'ap_umsetzung_werte',
}
for (const [key, table] of Object.entries(werteTables)) {
  data.werte[key] = readTable(table)
    .map((r) => ({
      code: r.code,
      text: r.text,
      sort: r.sort,
      historic: asBool(r.historic),
      // ekzaehleinheit references einheit werte by UUID, not by code
      ...(key === 'einheit' ? { id: r.id } : {}),
    }))
    .filter((r) => r.code !== undefined)
}

const adressenAll = readTable('adresse')
const adressenById = new Map(adressenAll.map((r) => [r.id, r]))

const taxAll = readTable('ae_taxonomies')
const apAll = readTable('ap')
const popAll = readTable('pop')
const tpopAll = readTable('tpop')
const kontrAll = readTable('tpopkontr')
const zaehlAll = readTable('tpopkontrzaehl')
const massnAll = readTable('tpopmassn')
const popberAll = readTable('popber')
const tpopberAll = readTable('tpopber')
const massnberAll = readTable('tpopmassnber')
const popmassnberAll = readTable('popmassnber')
const apberAll = readTable('apber')
const zielAll = readTable('ziel')
const erfkritAll = readTable('erfkrit')
const ekzaehleinheitAll = readTable('ekzaehleinheit')
// apf2 scopes an ap's beob by its apart rows: the ae_taxonomies ids the ap
// associates itself with (usually the same taxid in several taxonomies —
// EvAB beob point at the SISF (2005) row while the ap's art uses DB-TAXREF
// (2017); 60 of 600 aps also list a second, closely related taxid)
const apartAll = readTable('apart')
const apOfBeobArtId = new Map()
for (const row of apartAll) {
  if (row.art_id !== null) apOfBeobArtId.set(row.art_id, row.ap_id)
}

const erfkritText = (code) => {
  if (code === null || code === undefined) return null
  const entry = data.werte.apErfkrit?.find(
    (w) => parseInt(w.code, 10) === parseInt(code, 10),
  )
  return entry ? entry.text : null
}

const popmassnberByPop = new Map()
for (const b of popmassnberAll) {
  const list = popmassnberByPop.get(b.pop_id) ?? []
  list.push({
    id: b.id,
    jahr: asInt(b.jahr),
    beurteilung: asInt(b.beurteilung),
    bemerkungen: b.bemerkungen,
  })
  popmassnberByPop.set(b.pop_id, list)
}
const popberByPop = new Map()
for (const b of popberAll) {
  const list = popberByPop.get(b.pop_id) ?? []
  list.push({
    id: b.id,
    jahr: asInt(b.jahr),
    entwicklung: asInt(b.entwicklung),
    bemerkungen: b.bemerkungen,
  })
  popberByPop.set(b.pop_id, list)
}
const tpopberByTpop = new Map()
for (const b of tpopberAll) {
  const list = tpopberByTpop.get(b.tpop_id) ?? []
  list.push({
    id: b.id,
    jahr: asInt(b.jahr),
    entwicklung: asInt(b.entwicklung),
    bemerkungen: b.bemerkungen,
  })
  tpopberByTpop.set(b.tpop_id, list)
}
const massnberByTpop = new Map()
for (const b of massnberAll) {
  const list = massnberByTpop.get(b.tpop_id) ?? []
  list.push({
    id: b.id,
    jahr: asInt(b.jahr),
    beurteilung: asInt(b.beurteilung),
    bemerkungen: b.bemerkungen,
  })
  massnberByTpop.set(b.tpop_id, list)
}
// historizations: one snapshot per (year, row) — usually only for years in
// which a report was written. Empty in demo dumps; imported when present.
const apHistoryAll = readTable('ap_history')
const popHistoryAll = readTable('pop_history')
const tpopHistoryAll = readTable('tpop_history')

const apHistoryById = new Map()
for (const h of apHistoryAll) {
  const list = apHistoryById.get(h.id) ?? []
  list.push({
    year: asInt(h.year),
    bearbeitung: asInt(h.bearbeitung),
    umsetzung: asInt(h.umsetzung),
    start_jahr: asInt(h.start_jahr),
  })
  apHistoryById.set(h.id, list)
}
const popHistoryById = new Map()
for (const h of popHistoryAll) {
  const list = popHistoryById.get(h.id) ?? []
  list.push({
    year: asInt(h.year),
    nr: asInt(h.nr),
    name: h.name,
    status: asInt(h.status),
    status_unklar: asBool(h.status_unklar),
    status_unklar_begruendung: h.status_unklar_begruendung,
    bekannt_seit: asInt(h.bekannt_seit),
  })
  popHistoryById.set(h.id, list)
}
const tpopHistoryById = new Map()
for (const h of tpopHistoryAll) {
  const list = tpopHistoryById.get(h.id) ?? []
  list.push({
    year: asInt(h.year),
    nr: asInt(h.nr),
    gemeinde: h.gemeinde,
    flurname: h.flurname,
    status: asInt(h.status),
    status_unklar: asBool(h.status_unklar),
    status_unklar_grund: h.status_unklar_grund,
    apber_relevant: asBool(h.apber_relevant),
    apber_relevant_grund: asInt(h.apber_relevant_grund),
    bekannt_seit: asInt(h.bekannt_seit),
  })
  tpopHistoryById.set(h.id, list)
}

const neededAdresseIds = new Set()

const massnByTpop = new Map()
for (const m of massnAll) {
  if (m.bearbeiter) neededAdresseIds.add(m.bearbeiter)
  const list = massnByTpop.get(m.tpop_id) ?? []
  list.push({
    id: m.id,
    typ: asInt(m.typ),
    beschreibung: m.beschreibung,
    jahr: asInt(m.jahr),
    datum: m.datum,
    bearbeiter: m.bearbeiter,
    bemerkungen: m.bemerkungen,
    plan_vorhanden: asBool(m.plan_vorhanden),
    plan_bezeichnung: m.plan_bezeichnung,
    flaeche: asFloat(m.flaeche),
    markierung: m.markierung,
    anz_triebe: asInt(m.anz_triebe),
    anz_pflanzen: asInt(m.anz_pflanzen),
    anz_pflanzstellen: asInt(m.anz_pflanzstellen),
    zieleinheit_einheit: asInt(m.zieleinheit_einheit),
    zieleinheit_anzahl: asInt(m.zieleinheit_anzahl),
    wirtspflanze: m.wirtspflanze,
    herkunft_pop: m.herkunft_pop,
    sammeldatum: m.sammeldatum,
    von_anzahl_individuen: asInt(m.von_anzahl_individuen),
    form: m.form,
    pflanzanordnung: m.pflanzanordnung,
  })
  massnByTpop.set(m.tpop_id, list)
}

const zaehlByKontr = new Map()
for (const z of zaehlAll) {
  const list = zaehlByKontr.get(z.tpopkontr_id) ?? []
  list.push({
    id: z.id,
    anzahl: asFloat(z.anzahl),
    einheit: asInt(z.einheit),
    methode: asInt(z.methode),
  })
  zaehlByKontr.set(z.tpopkontr_id, list)
}

const kontrByTpop = new Map()
let skippedFreiwillig = 0
for (const k of kontrAll) {
  if (!KONTROLL_TYPEN.includes(k.typ)) continue
  if (k.bearbeiter) neededAdresseIds.add(k.bearbeiter)
  const list = kontrByTpop.get(k.tpop_id) ?? []
  list.push({
    id: k.id,
    typ: k.typ,
    datum: k.datum,
    jahr: asInt(k.jahr),
    bearbeiter: k.bearbeiter,
    vitalitaet: k.vitalitaet,
    ueberlebensrate: asInt(k.ueberlebensrate),
    entwicklung: asInt(k.entwicklung),
    ursachen: k.ursachen,
    erfolgsbeurteilung: k.erfolgsbeurteilung,
    umsetzung_aendern: k.umsetzung_aendern,
    kontrolle_aendern: k.kontrolle_aendern,
    bemerkungen: k.bemerkungen,
    lr_delarze: k.lr_delarze,
    flaeche: asInt(k.flaeche),
    lr_umgebung_delarze: k.lr_umgebung_delarze,
    vegetationstyp: k.vegetationstyp,
    konkurrenz: k.konkurrenz,
    moosschicht: k.moosschicht,
    krautschicht: k.krautschicht,
    strauchschicht: k.strauchschicht,
    baumschicht: k.baumschicht,
    idealbiotop_uebereinstimmung: asInt(k.idealbiotop_uebereinstimmung),
    handlungsbedarf: k.handlungsbedarf,
    flaeche_ueberprueft: asInt(k.flaeche_ueberprueft),
    plan_vorhanden: asBool(k.plan_vorhanden),
    deckung_vegetation: asInt(k.deckung_vegetation),
    deckung_nackter_boden: asInt(k.deckung_nackter_boden),
    deckung_ap_art: asInt(k.deckung_ap_art),
    jungpflanzen_vorhanden: asBool(k.jungpflanzen_vorhanden),
    vegetationshoehe_maximum: asInt(k.vegetationshoehe_maximum),
    vegetationshoehe_mittel: asInt(k.vegetationshoehe_mittel),
    gefaehrdung: k.gefaehrdung,
    apber_nicht_relevant: asBool(k.apber_nicht_relevant),
    apber_nicht_relevant_grund: k.apber_nicht_relevant_grund,
    zaehl: zaehlByKontr.get(k.id) ?? [],
  })
  kontrByTpop.set(k.tpop_id, list)
}

const tpopByPop = new Map()
for (const t of tpopAll) {
  if (t.ekf_kontrolleur) neededAdresseIds.add(t.ekf_kontrolleur)
  const list = tpopByPop.get(t.pop_id) ?? []
  list.push({
    id: t.id,
    nr: asInt(t.nr),
    gemeinde: t.gemeinde,
    flurname: t.flurname,
    geom_point: ewkbToPoint(t.geom_point),
    radius: asInt(t.radius),
    hoehe: asInt(t.hoehe),
    exposition: t.exposition,
    klima: t.klima,
    neigung: t.neigung,
    boden_typ: t.boden_typ,
    boden_kalkgehalt: t.boden_kalkgehalt,
    boden_durchlaessigkeit: t.boden_durchlaessigkeit,
    boden_humus: t.boden_humus,
    boden_naehrstoffgehalt: t.boden_naehrstoffgehalt,
    boden_abtrag: t.boden_abtrag,
    wasserhaushalt: t.wasserhaushalt,
    beschreibung: t.beschreibung,
    kataster_nr: t.kataster_nr,
    status: asInt(t.status),
    status_unklar: asBool(t.status_unklar),
    status_unklar_grund: t.status_unklar_grund,
    apber_relevant: asBool(t.apber_relevant),
    apber_relevant_grund: asInt(t.apber_relevant_grund),
    bekannt_seit: asInt(t.bekannt_seit),
    eigentuemer: t.eigentuemer,
    kontakt: t.kontakt,
    nutzungszone: t.nutzungszone,
    bewirtschafter: t.bewirtschafter,
    bewirtschaftung: t.bewirtschaftung,
    ekfrequenz_startjahr: asInt(t.ekfrequenz_startjahr),
    ekfrequenz_abweichend: asBool(t.ekfrequenz_abweichend),
    ekf_kontrolleur: t.ekf_kontrolleur,
    bemerkungen: t.bemerkungen,
    kontrollen: kontrByTpop.get(t.id) ?? [],
    massnahmen: massnByTpop.get(t.id) ?? [],
    histories: (tpopHistoryById.get(t.id) ?? []).sort((a, b) => a.year - b.year),
    berichte: (tpopberByTpop.get(t.id) ?? []).sort((a, b) => a.jahr - b.jahr),
    massnberichte: (massnberByTpop.get(t.id) ?? []).sort((a, b) => a.jahr - b.jahr),
  })
  tpopByPop.set(t.pop_id, list)
}

const popByAp = new Map()
for (const p of popAll) {
  const list = popByAp.get(p.ap_id) ?? []
  list.push({
    id: p.id,
    nr: asInt(p.nr),
    name: p.name,
    status: asInt(p.status),
    status_unklar: asBool(p.status_unklar),
    status_unklar_begruendung: p.status_unklar_begruendung,
    bekannt_seit: asInt(p.bekannt_seit),
    geom_point: ewkbToPoint(p.geom_point),
    tpops: tpopByPop.get(p.id) ?? [],
    histories: (popHistoryById.get(p.id) ?? []).sort((a, b) => a.year - b.year),
    berichte: (popberByPop.get(p.id) ?? []).sort((a, b) => a.jahr - b.jahr),
    massnberichte: (popmassnberByPop.get(p.id) ?? []).sort((a, b) => a.jahr - b.jahr),
  })
  popByAp.set(p.ap_id, list)
}

const apByArt = new Map(apAll.map((a) => [a.art_id, a]))
const taxById = new Map(taxAll.map((t) => [t.id, t]))

// which arts to extract, by scope — always sorted by artname for determinism
const selectedArts = (() => {
  if (scope === 'example') {
    return ARTNAMES.map((artname) => {
      const tax = taxAll.find((t) => t.artname === artname)
      if (!tax) throw new Error(`Species not found in ae_taxonomies: ${artname}`)
      return tax
    })
  }
  if (scope.startsWith('single:')) {
    const artname = scope.slice('single:'.length)
    const tax = taxAll.find((t) => t.artname === artname)
    if (!tax) throw new Error(`Species not found in ae_taxonomies: ${artname}`)
    return [tax]
  }
  if (scope.startsWith('report:')) {
    const year = parseInt(scope.slice('report:'.length), 10)
    if (!Number.isFinite(year)) throw new Error(`APF2_SCOPE: invalid year in ${scope}`)
    const withBer = new Set(
      apberAll
        .filter((b) => parseInt(b.jahr, 10) === year)
        .map((b) => b.ap_id),
    )
    return apAll.filter((a) => withBer.has(a.id)).map((a) => taxById.get(a.art_id))
  }
  if (scope === 'all') {
    return apAll.map((a) => taxById.get(a.art_id))
  }
  throw new Error(`APF2_SCOPE: unknown scope ${scope}`)
})()
console.log(`scope ${scope}: ${selectedArts.length} arts`)

// beob (Beobachtungen) of the selected arts, streamed and filtered while
// reading the dump (the table's COPY data is ~1.3 GB). Rows of other arts
// are dropped on the fly; Absenzen are kept — ps marks them via
// data.absenz and shows a red badge next to their label. datum/autor/quelle
// are apf2 columns outside data — the generator adds them into the ps data
// jsonb so that ps labels (label_creation) can reference them
const selectedApIds = new Set(
  selectedArts.map((tax) => apByArt.get(tax.id)?.id).filter(Boolean),
)
const beobByApId = new Map()
await streamTable('beob', (row) => {
  const apId = apOfBeobArtId.get(row.art_id)
  if (!selectedApIds.has(apId)) return
  const list = beobByApId.get(apId) ?? []
  list.push({
    id: row.id,
    quelle: row.quelle,
    id_field: row.id_field,
    datum: row.datum,
    autor: row.autor,
    data: row.data === null ? null : JSON.parse(row.data),
    tpop_id: row.tpop_id,
    nicht_zuordnen: asBool(row.nicht_zuordnen),
    bemerkungen: row.bemerkungen,
    geom_point: ewkbToPoint(row.geom_point),
    absenz: row.absenz === 't',
  })
  beobByApId.set(apId, list)
})
const beobCount = [...beobByApId.values()].reduce((sum, l) => sum + l.length, 0)
const beobAbsenzCount = [...beobByApId.values()].reduce(
  (sum, l) => sum + l.filter((b) => b.absenz).length,
  0,
)
console.log(
  `beob: ${beobCount} rows (${beobAbsenzCount} Absenzen, shown with a badge)`,
)

for (const tax of selectedArts) {
  if (!tax) throw new Error('ap row without ae_taxonomies entry')
  const ap = apByArt.get(tax.id)
  if (!ap) throw new Error(`No ap row for ${tax.artname} (${tax.id})`)
  if (ap.bearbeiter) neededAdresseIds.add(ap.bearbeiter)
  const pops = popByAp.get(ap.id) ?? []
  const tpopCount = pops.reduce((sum, p) => sum + p.tpops.length, 0)
  const kontrCount = pops.reduce(
    (sum, p) => sum + p.tpops.reduce((s, t) => s + t.kontrollen.length, 0),
    0,
  )
  const massnCount = pops.reduce(
    (sum, p) => sum + p.tpops.reduce((s, t) => s + t.massnahmen.length, 0),
    0,
  )
  const beobArtCount = (beobByApId.get(ap.id) ?? []).length
  console.log(
    `${tax.artname}: ${pops.length} pops, ${tpopCount} tpops, ${kontrCount} kontrollen, ${massnCount} massnahmen, ${beobArtCount} beob`,
  )
  data.arts.push({
    taxonomie: {
      id: tax.id,
      taxid: tax.taxid,
      artname: tax.artname,
      familie: tax.familie,
      taxonomie_name: tax.taxonomie_name,
    },
    ap: {
      id: ap.id,
      bearbeitung: asInt(ap.bearbeitung),
      start_jahr: asInt(ap.start_jahr),
      umsetzung: asInt(ap.umsetzung),
      bearbeiter: ap.bearbeiter,
      ekf_beobachtungszeitpunkt: ap.ekf_beobachtungszeitpunkt,
      histories: (apHistoryById.get(ap.id) ?? []).sort((a, b) => a.year - b.year),
      // the zielrelevant counting unit (ekzaehleinheit.zielrelevant = TRUE)
      zielrelevant_einheit: (() => {
        const ekze = ekzaehleinheitAll.find(
          (e) => e.ap_id === ap.id && e.zielrelevant === 't',
        )
        if (!ekze) return null
        const werte = data.werte.einheit?.find((w) => w.id === ekze.zaehleinheit_id)
        return werte ? werte.text : null
      })(),
      erfkrit: (erfkritAll.filter((e) => e.ap_id === ap.id) ?? [])
        .map((e) => ({
          erfolg: asInt(e.erfolg),
          kriterien: e.kriterien,
        }))
        .filter((e) => e.erfolg != null),
      ziele: (zielAll.filter((z) => z.ap_id === ap.id) ?? [])
        .map((z) => ({
          id: z.id,
          jahr: asInt(z.jahr),
          typ: asInt(z.typ),
          bezeichnung: z.bezeichnung,
          erreichung: z.erreichung,
          bemerkungen: z.bemerkungen,
        }))
        .filter((z) => z.jahr != null)
        .sort((a, b) => a.jahr - b.jahr),
      berichte: (apberAll.filter((b) => b.ap_id === ap.id) ?? [])
        .map((b) => ({
          id: b.id,
          jahr: asInt(b.jahr),
          situation: b.situation,
          vergleich_vorjahr_gesamtziel: b.vergleich_vorjahr_gesamtziel,
          beurteilung: asInt(b.beurteilung),
          beurteilung_text: erfkritText(b.beurteilung),
          veraenderung_zum_vorjahr: b.veraenderung_zum_vorjahr,
          apber_analyse: b.apber_analyse,
          konsequenzen_umsetzung: b.konsequenzen_umsetzung,
          konsequenzen_erfolgskontrolle: b.konsequenzen_erfolgskontrolle,
          biotope_neue: b.biotope_neue,
          biotope_optimieren: b.biotope_optimieren,
          massnahmen_optimieren: b.massnahmen_optimieren,
          wirkung_auf_art: b.wirkung_auf_art,
          massnahmen_ap_bearb: b.massnahmen_ap_bearb,
          massnahmen_planung_vs_ausfuehrung: b.massnahmen_planung_vs_ausfuehrung,
        }))
        .filter((b) => b.jahr != null)
        .sort((a, b) => a.jahr - b.jahr),
    },
    pops,
    beobachtungen: beobByApId.get(ap.id) ?? [],
  })
}

data.adressen = [...neededAdresseIds]
  .filter((id) => adressenById.has(id))
  .map((id) => ({ id, name: adressenById.get(id).name }))



// the committed example stays pretty-printed; big scopes get compact JSON
writeFileSync(outPath, JSON.stringify(data, ...(scope === 'example' ? [null, 1] : [])))
console.log(`Written: ${outPath}`)
