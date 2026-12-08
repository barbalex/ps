/**
 * Every word the window says. The English is here, in this one place: it is
 * the source (the type `Texts`), what every other language is written
 * against in full (texts.de.ts, texts.fr.ts, texts.it.ts), and what is said
 * where none is chosen. Which language that is, is decided once per process
 * (src/main/state.ts); `texts` follows it, and every card reads it as it
 * renders. The agent's state itself is put into words by the main process
 * (state.ts), so that the tray and the window say it the same way.
 *
 * The words are the app's own where it has them (its message catalogs,
 * src/i18n/) — Ort, Kontrolle, Massnahme; lieu, contrôle; luogo, controllo
 * —, and it says du, tu, tu, as the app does. The steps for QGIS name QGIS's
 * own labels in each language, read off its translations (3.40): a French
 * QGIS shows French menus.
 */
import type { EditTable } from '../agent/protocol.ts'
import { whenSpeaking, type InLanguages, type Language } from '../main/state.ts'
import { GIS_SCHEMA, layersDone, saidLayers } from './format.ts'
import { TESTERS_GUIDES } from './guides.ts'
import { de } from './texts.de.ts'
import { fr } from './texts.fr.ts'
import { it } from './texts.it.ts'

export const en = {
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

  /** the waiting edits, kept in a file and brought back from one (proposal, §10) */
  keepEdits: 'Keep them in a file',
  bringEdits: 'Bring edits back from a file…',
  /** what was kept, and where — they wait here still: keeping is not removing */
  keptEdits: (count: number, path: string) =>
    `${count} edit${count === 1 ? '' : 's'} kept in ${path}. They still wait here to be sent.`,
  keptNothing: 'Nothing waits to be kept.',
  /** what came back from a file: it waits to be sent anew — and what could not be read */
  broughtBack: ({ kept, broken }: { kept: number; broken: number }) =>
    [
      kept === 0 ?
        'No edit was brought back.'
      : `${kept} edit${kept === 1 ? ' was' : 's were'} brought back — ${kept === 1 ? 'it waits' : 'they wait'} to be sent.`,
      broken === 0 ? null : (
        `${broken} edit${broken === 1 ? ' could not be read and was' : 's could not be read and were'} left out.`
      ),
    ]
      .filter((part) => part !== null)
      .join(' '),

  /** the local data: what is on this computer, and its removal (proposal, §6) */
  localData: 'Local data',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} on this computer — ${en.projects(projects)}, ${en.places(places)}`,
  dataOf: (whose: string) => `This is the data of ${whose}.`,
  projectCounts: (subprojects: number, places: number, chosen: number | null) =>
    [
      en.subprojects(subprojects),
      en.places(places),
      // how many of them the GIS offers (the working set) — nothing to
      // choose where a project has no subproject
      ...(subprojects === 0 ?
        []
      : [chosen === null ? en.allInGis : en.chosenInGis(chosen, subprojects)]),
    ].join(', '),
  removeData: 'Remove local data…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'The local data' : `The data of ${whose}`} is removed from this computer: every project and place, and the edits the server has not accepted yet.`,
  /** what goes with the removal — the way to keep it is said right after, in the ask */
  removeLoses: (count: number) =>
    `${count} edit${count === 1 ? '' : 's'} the server has not accepted ${count === 1 ? 'is' : 'are'} lost with it.`,
  removeAnew: 'The companion then downloads your data anew.',
  removeKeeps:
    'You stay signed in. A GIS connected to this database loses its connection.',
  removeIt: 'Remove it',
  removeDiscarding: (count: number) =>
    `Remove it, discarding ${count} edit${count === 1 ? '' : 's'}`,
  removed: 'The local data is removed.',
  /** the ask, where edits would be lost: the file first — asked where by the desktop */
  removeKeepFirst: 'Keep them in a file first',
  /** …and where no agent serves, so that nothing can be kept from here */
  removeKeepHow: (signedIn: boolean): string =>
    signedIn ?
      'To keep them in a file, start the agent first.'
    : 'To keep them in a file, sign in first.',

  /**
   * The working set: which of a project’s subprojects the GIS offers
   * (agent/workingSet.ts) — in apflora a subproject is a species. Nothing is
   * downloaded less for it: the rows stay, the layers are fewer.
   */
  allInGis: 'all in the GIS',
  chosenInGis: (chosen: number, of: number) => `${chosen} of ${of} in the GIS`,
  /** the button beside a project in the card of the local data, where an agent serves */
  chooseSubprojects: 'Choose subprojects…',
  /** what a choice means: said in the picker, under what was pasted */
  choiceWhat:
    'The GIS offers the chosen subprojects’ layers alone. The others’ layers leave it — a QGIS project that saved them loses them until they are chosen again. Nothing is deleted, and edits are sent all the same.',
  /** the picker of a project’s subprojects (SubprojectPicker.tsx) */
  readingSubprojects: 'Reading the subprojects…',
  inTheGis: 'Subprojects in the GIS',
  search: 'Search by name',
  noneFound: 'No subproject of this project is named so.',
  chooseAll: 'All',
  chooseNone: 'None',
  /** …of those the search lists */
  chooseFound: (count: number) => `Choose the ${count} found`,
  /** the way for a list of names — a species list: pasted, one a line, each matched on its whole name */
  pasteNames: 'Paste names, one a line',
  chooseThem: 'Choose them',
  pasted: (found: number, notFound: string[]) =>
    [
      `${found} subproject${found === 1 ? '' : 's'} chosen.`,
      notFound.length === 0 ? null : `Not found: ${notFound.join(', ')}.`,
    ]
      .filter((part) => part !== null)
      .join(' '),
  chosenOf: (chosen: number, of: number) => `${chosen} of ${of} chosen`,
  apply: 'Apply',
  cancel: 'Cancel',
  /** what a choice came to — the notice once it is made */
  choiceMade: (what: {
    chosen: number | null
    of: number
    dropped: number
    created: number
  }) =>
    what.chosen === null ?
      `Every subproject of the project is in the GIS again${what.created === 0 ? '' : ` — ${layersDone(what.created, 'layer made', 'layers made')}`}.`
    : `${what.chosen} of ${what.of} subprojects in the GIS${saidLayers([
        what.dropped === 0 ?
          null
        : layersDone(what.dropped, 'layer left', 'layers left'),
        what.created === 0 ?
          null
        : layersDone(what.created, 'layer made', 'layers made'),
      ])}.`,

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

  /** how a GIS connects — QGIS 3.40 is the one that was run (README, "Connect a GIS"); its labels as QGIS shows them */
  inQgis: 'In QGIS',
  qgisSteps: [
    'Layer ▸ Add Layer ▸ Add PostGIS Layers…, then New.',
    'In the connection window, field by field:',
    `Test Connection, then OK. Connect, open the schema ${GIS_SCHEMA}, tick the layers, then Add.`,
    'QGIS takes each layer’s key by itself — the first column. Where a Primary key is asked for, it is the one named beside the layer.',
    'Or in the Browser panel: PostgreSQL, the connection, the schema, double-click a layer.',
  ],
  /** under the step that opens the connection window */
  qgisWindowAt: 1,
  /**
   * The connection window of QGIS 3.40, field by field — read off its own
   * (README, "Connect a GIS"): Service, SSL mode and Session role have a
   * default that works, and the Basic tab of Authentication takes the two.
   */
  qgisWindow: [
    ['Name', 'as you like'],
    ['Service', 'leave it empty'],
    ['Host, Port, Database', 'the three values above'],
    ['SSL mode', 'leave it at prefer'],
    ['Session role', 'leave it empty'],
    [
      'Authentication',
      'the tab Basic: User name and Password as above, and Store ticked beside both — or QGIS asks for them at every start',
    ],
    ['The checkboxes', 'as they are'],
  ] as readonly (readonly [string, string])[],
  /** how the layers are named — one per project, subproject and place level (src/agent/fieldViews.ts) */
  layersHow:
    'One layer per project, subproject and place level, named as the app names them: the project, then the subproject, then the level, then the shape — apflora_migrated_abies_alba_mill_populations_points, apflora_migrated_abies_alba_mill_population_actions_points, apflora_migrated_abies_alba_mill_population_checks_points. The project areas are projects.',
  /** what the agent says exists — under it, the layers by name */
  layersHere: 'The layers of this database:',
  key: (column: string) => `key ${column}`,
  fromGis:
    'Only geometries are edited from the GIS; each change goes to the app and shows under Edits. The other schemas are the companion’s own.',
  otherGis:
    'ArcGIS Pro has not been tested with this companion yet, but we assume it works. If you own ArcGIS Pro, please tell us if it works or how it fails.',
  /** the tester's guide says how — in the companion's public repository, by language (guides.ts) */
  tryIt: 'The tester’s guide says how:',
  testersGuide: TESTERS_GUIDES,

  pause: 'Pause syncing',
  resume: 'Resume syncing',
  restart: 'Restart agent',
  openData: 'Open data directory',

  /** whether the companion starts with the computer — off by default, the user's choice (proposal, §6) */
  startWithComputer: 'Start with the computer',
  /** what it means: the companion works on at every login — unseen where there is a tray */
  startWithComputerHow: (tray: boolean): string =>
    tray ?
      'At every login the companion starts and syncs in the background; its window stays closed and opens from the tray.'
    : 'At every login the companion starts in a window and syncs.',

  /** the sign-in — local-postgis-sync-proposal.md, §8 */
  signIn: 'Sign in',
  /** on the button while the browser is open on the consent page */
  signingIn: 'Signing in…',
  waitingForBrowser:
    'The browser is open on the sign-in page. Finish the sign-in there — the companion gives up after five minutes.',
  /**
   * What the companion is — shown signed in and signed out, a paragraph per
   * part; **a word** stands bold
   */
  whatItIs: [
    'This companion enables you to edit geometries from promote-species.app (‘the app’) inside your own GIS program.',
    'The companion keeps a continually synced copy of your data in a database on this computer. You can connect your GIS to that copy, then edit the **geometries** of your projects, places, actions and checks. The companion sends every change to the app.',
    'Everything else is changed in the app (creating and deleting rows, editing non-geometry fields).',
  ],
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

  /** the report for whoever supports a user (proposal, §10): copied, never shown */
  copyDiagnostics: 'Copy diagnostics for support',
  diagnosticsWhat:
    'Versions, the state of the sync and the end of the log — no token, no geometry, no data of a row.',
  diagnosticsCopied: 'The diagnostics are on the clipboard.',

  about: (app: {
    version: string
    electron: string
    node: string
    platform: string
  }) =>
    `PS GIS companion ${app.version} · Electron ${app.electron} · Node ${app.node} · ${app.platform}`,
  agent: (pid: number, startedAt: string) =>
    `Agent ${pid}, started at ${startedAt}`,
  dataDir: (dir: string) => `Data directory: ${dir}`,
  /** a newer companion than this one exists — one line, with the link to its installer */
  updateReady: (version: string) => `An update is ready: ${version}`,
  /** the link's word: the desktop's browser gets the installer */
  download: 'Download',
  /** where the server refused a shape and no newer companion is known: the way to the repository's releases */
  newestRelease: 'Newest release',
}

/** every word of the window, as the English has it — what each other language is, in full */
export type Texts = typeof en

const inLanguages: InLanguages<Texts> = { en, de, fr, it }

/** the words of a language */
export const textsOf = (language: Language): Texts => inLanguages[language]

/**
 * The words of the window, in the language spoken. A binding that follows
 * the language (state.ts's speak) — read as each card renders, so that a
 * change is shown with the next view.
 */
export let texts: Texts = en
whenSpeaking((language) => {
  texts = textsOf(language)
})
