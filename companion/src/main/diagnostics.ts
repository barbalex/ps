import type { DataReport, Diagnostics } from '../agent/protocol.ts'
import type { CompanionView } from './bridge.ts'
import type { IdentityState } from './identity.ts'
import type { LogLine } from './logs.ts'
import type { SupervisorView } from './supervisor.ts'

/**
 * The report for whoever supports a user — "Copy diagnostics" in the window
 * (local-postgis-sync-proposal.md, §10): "Diagnostics report versions,
 * dataset sizes, committed cursors, last successful apply and categorized
 * errors — without tokens, private row contents or coordinates."
 *
 * Without Electron, and English whatever the window speaks: support reads it.
 * What it says of the data are counts and positions — a project's name, a
 * place's label and a geometry are never handed to it, and what looks like a
 * token or a GeoJSON geometry anywhere in it is masked.
 */

export type DiagnosticsSource = {
  /** the view as the window has it (bridge.ts) */
  view: CompanionView
  /** what the data directory holds; null where that was not to be had */
  report: DataReport | null
  /** what a serving agent knows of its sync (agent/protocol.ts); null where none serves */
  agent: Diagnostics | null
  /** the last lines of the log */
  lines: readonly LogLine[]
  /** what could not be had for the report, and why — said in it, that nothing is missing silently */
  notHad?: readonly string[]
  now: number
}

/** how many lines of the log the report ends with */
export const DIAGNOSTIC_LOG_LINES = 100

/** a JWT wherever it stands: three base64url parts, the first of a JSON object */
const jwt = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g
/** what follows "Bearer", up to the next blank or quote */
const bearer = /(\bBearer)[ \t]+[A-Za-z0-9\-._~+/]+=*/g
/** a position in brackets — a GeoJSON position, as a pair or a triple: `[8.5,47.5]` */
const bracketed =
  /\[\s*-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?)?\s*\]/g
/** a position as text — two numbers with a space, at the end of a list or in brackets: `(8.5 47.5)`, `8 47,` */
const paired = /-?\d{1,3}(?:\.\d+)?\s+-?\d{1,3}(?:\.\d+)?(?=\s*[,)])/g

/** every token a text may carry, made unsayable */
export const maskTokens = (text: string): string =>
  text.replace(jwt, '<token>').replace(bearer, '$1 <token>')

/**
 * What is never said, wherever it stands in a report: tokens, and a position
 * — the report's own lines hold none by construction (counts and words), so
 * this is for the log's tail and an error's words.
 */
export const mask = (text: string): string =>
  maskTokens(text)
    .replace(bracketed, '[<geometry>]')
    .replace(paired, '<geometry>')

const yesNo = (value: boolean) => (value ? 'yes' : 'no')
const when = (at: number) => new Date(at).toISOString()
const line = (label: string, value: string) => `${label}: ${value}`
/** a size in bytes, in the unit that says it shortest: 318 B, 1.21 GiB */
const size = (bytes: number) => {
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  if (unit === 0 && value < 1) return `${bytes} B`
  return `${value.toFixed(
    value < 10 ? 2
    : value < 100 ? 1
    : 0,
  )} ${units[unit]}`
}
/** what the agent reports every round */
type Status = NonNullable<SupervisorView['status']>

const stateOf = ({ phase, reason, retryAt, restarts }: SupervisorView) =>
  [
    phase,
    ...(reason === null ? [] : [`— ${reason}`]),
    ...(retryAt === null ? [] : [`— a new start is due at ${when(retryAt)}`]),
    ...(restarts > 0 ? [`— started again ${restarts} time(s)`] : []),
  ].join(' ')

/** the sign-in as a fact: whose, where anyone is — an id and an address say who to look for, a name says nothing more */
const signedInOf = (identity: IdentityState): string => {
  switch (identity.state) {
    case 'signed-in':
      return `yes — user ${identity.user.id} (${identity.user.email})${
        identity.sessionOnly ? ', for this session only' : ''
      }`
    case 'signing-in':
      return 'being signed in'
    case 'signed-out':
      return `no (${identity.why})`
  }
}

const gateOf = (gate: Status['gate']) =>
  [
    gate.waitingSince === null ?
      'no GIS client holds the sync'
    : `a GIS client holds the sync since ${when(gate.waitingSince)}`,
    `${gate.failures} of the agent’s transactions failed on a GIS client’s${
      gate.lastFailure === null ? '' : ` — the last: ${gate.lastFailure}`
    }`,
  ].join('; ')

const scopeOf = (scope: Status['scope']) => {
  if (scope === null) return 'not compared with the server yet'
  const pruned =
    scope.pruned === null ?
      'what it pruned is not said'
    : `pruned ${scope.pruned.projects} projects, ${scope.pruned.subprojects} subprojects, ${scope.pruned.places} places`
  return `compared at ${scope.at}; ${pruned}${
    scope.error === undefined ? '' : `; error: ${scope.error}`
  }`
}

const dataOf = (report: DataReport) => {
  if (!report.present) return 'nothing in the data directory'
  const count = (of: 'subprojects' | 'places') =>
    report.projects.reduce((sum, project) => sum + project[of], 0)
  return [
    size(report.bytes),
    `${report.projects.length} projects, ${count('subprojects')} subprojects, ${count('places')} places`,
    `${report.unsent} edit(s) the server has not accepted`,
    ...(report.owner === null ? [] : [`of user ${report.owner.userId}`]),
  ].join('; ')
}

const errorsOf = (errors: Diagnostics['errors']) =>
  (Object.keys(errors) as (keyof Diagnostics['errors'])[])
    .map((kind) => {
      const { count, last } = errors[kind]
      return `${kind} ${count}${last === null ? '' : ` (the last: ${last})`}`
    })
    .join('; ')

/**
 * The working set (agent/workingSet.ts): the projects that are reduced, each
 * with how many of its subprojects the GIS offers — that nobody looks for the
 * layers that were chosen away. Of what the data directory holds where that
 * was read; else of what the agent knows. No name comes with it.
 */
const workingSetOf = (
  report: DataReport | null,
  agent: Diagnostics | null,
): string => {
  const reduced: { chosen: number; subprojects: number }[] =
    report === null ?
      (agent?.workingSet ?? [])
    : report.projects.flatMap(({ chosen, subprojects }) =>
        chosen === null ? [] : [{ chosen, subprojects }],
      )
  if (report === null && agent === null) return 'not read'
  if (reduced.length === 0) {
    return 'every project whole — all its subprojects in the GIS'
  }
  return `${reduced.length} project(s) reduced — ${reduced
    .map(
      ({ chosen, subprojects }) =>
        `${chosen} of ${subprojects} subprojects in the GIS`,
    )
    .join('; ')}`
}

/** the report, as one text: a line per fact, and the log's tail under it */
export const diagnosticsText = ({
  view,
  report,
  agent,
  lines,
  notHad = [],
  now,
}: DiagnosticsSource): string => {
  const { supervisor, identity, app } = view
  const status = supervisor.status
  const out: string[] = [
    'PS GIS companion — diagnostics',
    line('written', when(now)),
    line(
      'companion',
      `${app.version} (${app.installed ? 'installed' : 'a checkout'})`,
    ),
    line('electron', app.electron),
    line('node', app.node),
    line('platform', app.platform),
    line('language', app.language),
    line('data directory', app.dataDir),
    line('state', stateOf(supervisor)),
    line('signed in', signedInOf(identity)),
    // the start with the computer (startUp.ts): not offered by a checkout,
    // and unknown where the platform's switch could not be read
    line(
      'starts with the computer',
      app.startWithComputer === null ?
        'not offered — a checkout —, or not read'
      : yesNo(app.startWithComputer),
    ),
    line('tray', yesNo(app.tray)),
  ]
  // what the agent reports every round (AgentStatus): only while one serves
  if (status !== null) {
    const { sync, edits, connections, gate, scope } = status
    out.push(
      line(
        'agent',
        `pid ${status.pid}, started at ${status.startedAt}, listening on port ${status.port}, paused: ${yesNo(status.paused)}`,
      ),
      line(
        'sync',
        `${sync.appliedStages} of ${sync.stages} stages applied; complete: ${yesNo(sync.applied)}; up to date: ${yesNo(sync.upToDate)}; errors: ${sync.errors}; restarts: ${sync.restarts}${
          sync.retryAt === null ?
            ''
          : `; a new start is due at ${when(sync.retryAt)}`
        }`,
      ),
    )
    if (sync.refused !== null) {
      out.push(line('refused by the server', sync.refused.table))
    }
    if (sync.lastError !== null) out.push(line('last error', sync.lastError))
    out.push(
      line(
        'edits',
        `${edits.pending} waiting, ${edits.sent} sent, ${edits.rejected} rejected`,
      ),
      line(
        'connections',
        `${connections.activeConnections} of ${connections.maxConnections} in use, ${connections.queuedQueries} queued`,
      ),
      line('gate', gateOf(gate)),
      line('scope', scopeOf(scope)),
    )
  } else {
    out.push(line('agent', 'none serves — no sync, no edits sent'))
  }
  // what the data directory holds: sizes and counts, whose it is by id
  out.push(line('data', report === null ? 'not read' : dataOf(report)))
  // what the agent read of its sync and its data (agent/diagnostics.ts)
  if (agent !== null) {
    out.push(
      line('last apply', agent.lastAppliedAt ?? 'never'),
      line('errors by kind', errorsOf(agent.errors)),
      line(
        'rows',
        agent.rows.map(({ table, rows }) => `${table} ${rows}`).join(', '),
      ),
      line(
        'cursors',
        agent.cursors.length === 0 ?
          'none committed'
        : agent.cursors
            .map(
              ({ subscription, shape, handle, offset, lastLsn }) =>
                `${subscription}/${shape} ${handle ?? 'no handle'} at ${offset ?? 'no offset'} (lsn ${lastLsn})`,
            )
            .join('; '),
      ),
    )
  }
  // the working set: counts, and no name — where the layers are fewer than
  // the subprojects, this says why
  out.push(line('working set', workingSetOf(report, agent)))
  // what was not to be had is said: a report that leaves something out without a word misleads
  for (const lacking of notHad) out.push(line('not to be had', lacking))
  out.push(`log, the last ${lines.length} line(s):`)
  for (const { text } of lines) out.push(`  ${text}`)
  return `${mask(out.join('\n'))}\n`
}
