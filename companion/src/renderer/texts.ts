/**
 * Every word the window says — English, in this one place (which languages
 * the desktop companion speaks is a later part of
 * local-postgis-sync-proposal.md). The agent's state itself is put into
 * words by the main process (src/main/state.ts), so that the tray and the
 * window say it the same way.
 */
import type { EditTable } from '../agent/protocol.ts'
import { GIS_SCHEMA } from './format.ts'

export const texts = {
  title: 'PS GIS companion',
  loading: 'Reading the companion’s state…',
  noBridge:
    'This window belongs to the desktop companion and is of no use on its own: it is opened by `npm run desktop` (README).',
  /** while a new start of the agent is due: when */
  againIn: (seconds: number) => `a new start in ${seconds} s`,

  /** what stands under the headline while there is no status to show */
  noStatus: {
    starting:
      'The agent is starting: it signs in, opens the local database and syncs.',
    stopping: 'The agent is ending: the local database closes with it.',
    stopped:
      'The agent is stopped. The local database is closed, and no GIS can connect until it is started again.',
    refused: 'The agent did not start, and is not started again on its own.',
    restarting:
      'The agent went away. It is started again by itself, each time after a longer pause.',
    failed:
      'The agent went away once too often and is not started again on its own. Start it anew from here or from the tray.',
  } as Record<string, string>,

  sync: 'Sync',
  progress: 'Progress',
  stages: (applied: number, of: number) => `${applied} of ${of} stages applied`,
  errors: 'Errors',
  none: 'none',
  errorsOf: (count: number, last: string | null) =>
    `${count} — the last: ${last ?? 'without saying what'}`,
  /** the sync service (Electric): shown when it was not reached */
  service: 'Service',
  serviceRetrying: (restarts: number, inSeconds: number) =>
    `not reached; the sync was started again ${restarts} time(s) so far, the next in ${inSeconds} s`,
  serviceRestarted: (restarts: number) =>
    `was not reached; the sync was started again ${restarts} time(s)`,
  scope: 'Scope',
  scopeNotYet: 'not compared with the server yet',
  scopeError: (at: string, error: string) =>
    `compared at ${at}, without success: ${error}`,
  scopeAt: (at: string) => `compared at ${at}`,
  scopeNothingLeft: (at: string) =>
    `compared at ${at}: nothing left the user’s reach`,
  scopeLeft: (at: string, what: string) =>
    `compared at ${at}: left the user’s reach and removed locally — ${what}`,
  projects: (count: number) => `${count} project${count === 1 ? '' : 's'}`,
  subprojects: (count: number) =>
    `${count} subproject${count === 1 ? '' : 's'}`,
  places: (count: number) => `${count} place${count === 1 ? '' : 's'}`,
  /** the gate: what the GIS clients' statements and transactions hold back */
  clients: 'GIS clients',
  clientsWaiting: (since: string) =>
    `the sync waits since ${since} for a GIS client’s read to end`,
  clientsFailed: (failures: number, last: string | null) =>
    `${failures} of the agent’s transactions failed on a GIS client’s — the last: ${last ?? 'without saying what'}`,
  clientsQuiet: 'none holds the sync back',

  edits: 'Edits',
  pending: (count: number, paused: boolean) =>
    `${count} waiting to be sent${paused ? ' — held while paused' : ''}`,
  sent: (count: number) =>
    `${count} sent, waiting for the server’s ${count === 1 ? 'row' : 'rows'}`,
  rejected: (count: number) => `${count} refused by the server`,
  /** the edits one by one (proposal, §6: "pending and refused edits") */
  editOf: (table: EditTable) =>
    ({
      projects: 'the project area of',
      places: 'the place',
      actions: 'the action',
      checks: 'the check',
    })[table],
  editSince: (at: string) => `waiting, since ${at}`,
  editSent: (at: string) => `sent at ${at}, waiting for the app’s row`,
  editRefused: 'refused by the server',
  moreEdits: (count: number) => `${count} more not shown — the oldest`,
  copyGeometry: 'Copy geometry',
  geometryCopied: 'The geometry is on the clipboard, as GeoJSON.',
  discard: 'Discard',
  discardAsk: 'Its geometry is lost — copy it first to keep it.',
  discardIt: 'Discard it',
  keepIt: 'Keep it',
  discarded: 'The refused edit is discarded.',

  /** the local data: what is on this computer, and its removal (proposal, §6) */
  localData: 'Local data',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} on this computer — ${texts.projects(projects)}, ${texts.places(places)}`,
  dataOf: (whose: string) => `This is the data of ${whose}.`,
  projectCounts: (subprojects: number, places: number) =>
    `${texts.subprojects(subprojects)}, ${texts.places(places)}`,
  removeData: 'Remove local data…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'The local data' : `The data of ${whose}`} is removed from this computer: every project and place, and the edits the server has not accepted yet.`,
  removeLoses: (count: number) =>
    `${count} edit${count === 1 ? '' : 's'} the server has not accepted ${count === 1 ? 'is' : 'are'} lost with it: copy ${count === 1 ? 'its' : 'their'} geometry under Edits first.`,
  removeAnew: 'The companion then downloads your data anew.',
  removeKeeps:
    'You stay signed in. A GIS connected to this database loses its connection.',
  removeIt: 'Remove it',
  removeDiscarding: (count: number) =>
    `Remove it, discarding ${count} edit${count === 1 ? '' : 's'}`,
  removed: 'The local data is removed.',

  connections: 'Connections',
  inUse: (active: number, max: number, queued: number) =>
    `${active} of ${max} in use, ${queued} waiting`,
  host: 'Host',
  port: 'Port',
  database: 'Database',
  user: 'User',
  password: 'Password',
  copy: 'Copy connection string',
  copied: 'The connection string is on the clipboard.',
  notCopied: 'The connection string could not be copied.',

  /** how a GIS connects — QGIS 3.40 is the one that was run (README, "Connect a GIS") */
  inQgis: 'In QGIS',
  qgisSteps: [
    'Layer ▸ Add Layer ▸ Add PostGIS Layers…, then New.',
    'Host, Port, Database, Username and Password: the five values above. OK, then Connect.',
    `Open the schema ${GIS_SCHEMA}, tick the layers, then Add.`,
    'QGIS takes each layer’s key by itself — the first column. Where a Primary key is asked for, it is the one named here.',
    'Or in the Browser panel: PostgreSQL, the connection, the schema, double-click a layer.',
  ],
  theProjectAreas: 'the project areas',
  key: (column: string) => `key ${column}`,
  fromGis:
    'Only geometries are edited from the GIS; each change goes to the app and shows under Edits. The other schemas are the companion’s own.',
  otherGis: 'ArcGIS Pro has not been tried with this companion yet.',

  pause: 'Pause syncing',
  resume: 'Resume syncing',
  restart: 'Restart agent',
  openData: 'Open data directory',

  /** the sign-in — local-postgis-sync-proposal.md, §8 */
  signIn: 'Sign in',
  /** on the button while the browser is open on the consent page */
  signingIn: 'Signing in…',
  waitingForBrowser:
    'The browser is open on the sign-in page. Finish the sign-in there — the companion gives up after five minutes.',
  /** what the companion is — shown signed in and signed out */
  whatItIs:
    'This companion keeps a copy of your data from promote-species.app in a database on this computer, kept in step with the app. A GIS program connects to that copy: in it you edit the geometries of your places, actions, checks and project areas, with your roles, and the companion sends every change to the app. Everything else is changed in the app, as before.',
  signInHow:
    'Signing in opens the browser. Allow it there, and the companion makes the copy.',
  signedInAs: (user: { email: string; name: string }) =>
    `Signed in as ${user.email}${user.name !== '' && user.name !== user.email ? ` (${user.name})` : ''}`,
  /** where the desktop has no secure place for the sign-in */
  sessionOnly:
    'Signed in for this session only: this computer has no secure place to keep the sign-in, so none is kept. Sign in again after the companion was ended.',
  signOut: 'Sign out',
  signedOut: 'Signed out. The local database stays where it is.',

  log: 'Log',
  nothingSaid: 'The agent said nothing yet.',

  about: (app: {
    version: string
    electron: string
    node: string
    platform: string
  }) =>
    `Companion ${app.version} · Electron ${app.electron} · Node ${app.node} · ${app.platform}`,
  agent: (pid: number, startedAt: string) =>
    `Agent ${pid}, started at ${startedAt}`,
  dataDir: (dir: string) => `Data directory: ${dir}`,
}
