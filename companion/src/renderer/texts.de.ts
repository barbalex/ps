import type { EditTable } from '../agent/protocol.ts'
import { GIS_SCHEMA } from './format.ts'
import { TESTERS_GUIDES } from './guides.ts'
import type { Texts } from './texts.ts'

/**
 * Every word the window says — German: the English (texts.ts) in full, typed
 * against it, so that a word missing or mistyped does not compile. Written
 * in the app's words where it has them, in the voice of the German tester's
 * guide (companion/testing/arcgis-pro_de.md): du, and Swiss spelling. The
 * steps for QGIS name QGIS's own labels, read off its German translation
 * (3.40).
 */
export const de: Texts = {
  title: 'PS GIS companion',
  loading: 'Liest den Zustand des Begleiters…',
  noBridge:
    'Dieses Fenster gehört zum Desktop-Begleiter und nützt allein nichts: Es wird durch `npm run desktop` geöffnet (README).',
  againIn: (seconds: number) => `ein neuer Start in ${seconds} s`,

  noStatus: {
    starting:
      'Der Agent startet: Er meldet sich an, öffnet die lokale Datenbank und synchronisiert.',
    stopping: 'Der Agent endet: Die lokale Datenbank wird mit ihm geschlossen.',
    stopped:
      'Der Agent ist beendet. Die lokale Datenbank ist geschlossen, und kein GIS-Programm kann sich verbinden, bis er wieder gestartet wird.',
    refused:
      'Der Agent ist nicht gestartet und wird nicht von selbst wieder gestartet.',
    restarting:
      'Der Agent ist verschwunden. Er wird von selbst wieder gestartet, jedes Mal nach einer längeren Pause.',
    failed:
      'Der Agent ist zu oft verschwunden und wird nicht von selbst wieder gestartet. Starte ihn hier oder über das Symbol des Begleiters neu.',
  },

  sync: 'Synchronisation',
  progress: 'Fortschritt',
  stages: (applied: number, of: number) =>
    `${applied} von ${of} Schritten angewendet`,
  errors: 'Fehler',
  none: 'keine',
  errorsOf: (count: number, last: string | null) =>
    `${count} — der letzte: ${last ?? 'ohne zu sagen was'}`,
  service: 'Dienst',
  serviceRetrying: (restarts: number, inSeconds: number) =>
    `nicht erreicht; die Synchronisation wurde bisher ${restarts}-mal neu gestartet, das nächste Mal in ${inSeconds} s`,
  serviceRestarted: (restarts: number) =>
    `wurde nicht erreicht; die Synchronisation wurde ${restarts}-mal neu gestartet`,
  scope: 'Umfang',
  scopeNotYet: 'noch nicht mit dem Server verglichen',
  scopeError: (at: string, error: string) =>
    `um ${at} verglichen, ohne Erfolg: ${error}`,
  scopeAt: (at: string) => `um ${at} verglichen`,
  scopeNothingLeft: (at: string) =>
    `um ${at} verglichen: nichts ist aus deiner Reichweite verschwunden`,
  scopeLeft: (at: string, what: string) =>
    `um ${at} verglichen: aus deiner Reichweite verschwunden und lokal entfernt — ${what}`,
  projects: (count: number) => `${count} Projekt${count === 1 ? '' : 'e'}`,
  subprojects: (count: number) =>
    `${count} Teilprojekt${count === 1 ? '' : 'e'}`,
  places: (count: number) => `${count} Ort${count === 1 ? '' : 'e'}`,
  clients: 'GIS-Programme',
  clientsWaiting: (since: string) =>
    `die Synchronisation wartet seit ${since}, bis ein GIS-Programm das Lesen beendet hat`,
  clientsFailed: (failures: number, last: string | null) =>
    `${failures} Transaktion${failures === 1 ? '' : 'en'} des Agenten ${failures === 1 ? 'ist' : 'sind'} an einem GIS-Programm gescheitert — die letzte: ${last ?? 'ohne zu sagen was'}`,
  clientsQuiet: 'keins hält die Synchronisation auf',

  edits: 'Änderungen',
  pending: (count: number, paused: boolean) =>
    `${count} ${count === 1 ? 'wartet' : 'warten'} aufs Senden${paused ? ' — zurückgehalten, solange pausiert' : ''}`,
  sent: (count: number) =>
    `${count} gesendet, ${count === 1 ? 'wartet' : 'warten'} auf ${count === 1 ? 'die Zeile' : 'die Zeilen'} des Servers`,
  rejected: (count: number) => `${count} vom Server abgelehnt`,
  editOf: (table: EditTable) =>
    ({
      projects: 'das Projektgebiet von',
      places: 'der Ort',
      actions: 'die Massnahme',
      checks: 'die Kontrolle',
    })[table],
  editSince: (at: string) => `wartet, seit ${at}`,
  editSent: (at: string) => `um ${at} gesendet, wartet auf die Zeile der App`,
  editRefused: 'vom Server abgelehnt',
  moreEdits: (count: number) => `${count} weitere nicht gezeigt — die ältesten`,
  copyGeometry: 'Geometrie kopieren',
  geometryCopied: 'Die Geometrie ist als GeoJSON in der Zwischenablage.',
  discard: 'Verwerfen',
  discardAsk:
    'Ihre Geometrie geht verloren — kopiere sie zuerst, um sie zu behalten.',
  discardIt: 'Ja, verwerfen',
  keepIt: 'Behalten',
  discarded: 'Die abgelehnte Änderung ist verworfen.',

  localData: 'Lokale Daten',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} auf diesem Computer — ${de.projects(projects)}, ${de.places(places)}`,
  dataOf: (whose: string) => `Das sind die Daten von ${whose}.`,
  projectCounts: (subprojects: number, places: number) =>
    `${de.subprojects(subprojects)}, ${de.places(places)}`,
  removeData: 'Lokale Daten entfernen…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'Die lokalen Daten' : `Die Daten von ${whose}`} werden von diesem Computer entfernt: jedes Projekt und jeder Ort, und die Änderungen, die der Server noch nicht angenommen hat.`,
  removeLoses: (count: number) =>
    `${count} ${count === 1 ? 'Änderung' : 'Änderungen'}, die der Server nicht angenommen hat, ${count === 1 ? 'geht' : 'gehen'} damit verloren: kopiere ${count === 1 ? 'ihre' : 'deren'} Geometrie zuerst unter «Änderungen».`,
  removeAnew: 'Der Begleiter lädt deine Daten danach neu herunter.',
  removeKeeps:
    'Du bleibst angemeldet. Ein GIS-Programm, das mit dieser Datenbank verbunden ist, verliert seine Verbindung.',
  removeIt: 'Entfernen',
  removeDiscarding: (count: number) =>
    `Entfernen und ${count} ${count === 1 ? 'Änderung' : 'Änderungen'} verwerfen`,
  removed: 'Die lokalen Daten sind entfernt.',

  connections: 'Verbindungen',
  inUse: (active: number, max: number, queued: number) =>
    `${active} von ${max} belegt, ${queued} wartend`,
  host: 'Host',
  port: 'Port',
  database: 'Datenbank',
  user: 'Benutzer',
  password: 'Passwort',
  copy: 'Verbindungsstring kopieren',
  copied: 'Der Verbindungsstring ist in der Zwischenablage.',
  notCopied: 'Der Verbindungsstring konnte nicht kopiert werden.',

  inQgis: 'In QGIS',
  qgisSteps: [
    'Layer ▸ Layer hinzufügen ▸ PostGIS-Layer hinzufügen…, dann Neu.',
    'Im Verbindungsfenster, Feld für Feld:',
    `Verbindung testen, dann OK. Verbinden, das Schema ${GIS_SCHEMA} öffnen, die Layer ankreuzen, dann Hinzufügen.`,
    'QGIS nimmt den Schlüssel jedes Layers von selbst — die erste Spalte. Wo ein Primärschlüssel verlangt wird, ist es der neben dem Layer genannte.',
    'Oder im Bedienfeld Browser: PostgreSQL, die Verbindung, das Schema, ein Layer doppelklicken.',
  ],
  qgisWindowAt: 1,
  qgisWindow: [
    ['Name', 'wie du willst'],
    ['Dienst', 'leer lassen'],
    ['Host, Port, Datenbank', 'die drei Werte oben'],
    ['SSL-Modus', 'bei prefer lassen'],
    ['Sitzungsrolle', 'leer lassen'],
    [
      'Authentifizierung',
      'der Reiter Basic: Benutzername und Kennwort wie oben, und bei beiden Speichern angekreuzt — sonst fragt QGIS sie bei jedem Start ab',
    ],
    ['Die Kontrollkästchen', 'wie sie sind'],
  ],
  layersHow:
    'Ein Layer pro Projekt, Teilprojekt und Ort-Stufe, benannt wie die App ihn benennt: das Projekt, dann das Teilprojekt, dann die Stufe, dann die Form — apflora_migrated_abies_alba_mill_populations_points, apflora_migrated_abies_alba_mill_population_actions_points, apflora_migrated_abies_alba_mill_population_checks_points. Die Projektgebiete sind projects.',
  layersHere: 'Die Layer dieser Datenbank:',
  key: (column: string) => `Schlüssel ${column}`,
  fromGis:
    'Im GIS-Programm werden nur Geometrien bearbeitet; jede Änderung geht in die App und erscheint unter «Änderungen». Die anderen Schemas gehören dem Begleiter selbst.',
  otherGis:
    'ArcGIS Pro wurde mit diesem Begleiter noch nicht getestet, wir gehen aber davon aus, dass es funktioniert. Wenn du ArcGIS Pro hast, sag uns bitte, ob es funktioniert oder wie es scheitert.',
  tryIt: 'Die Testanleitung sagt wie:',
  testersGuide: TESTERS_GUIDES,

  pause: 'Synchronisation anhalten',
  resume: 'Synchronisation fortsetzen',
  restart: 'Agent neu starten',
  openData: 'Datenverzeichnis öffnen',

  signIn: 'Anmelden',
  signingIn: 'Anmeldung läuft…',
  waitingForBrowser:
    'Im Browser ist die Anmeldeseite offen. Schliesse die Anmeldung dort ab — der Begleiter gibt nach fünf Minuten auf.',
  whatItIs: [
    'Dieser Begleiter ermöglicht dir, Geometrien aus promote-species.app («die App») in deinem eigenen GIS-Programm zu bearbeiten.',
    'Der Begleiter hält eine laufend synchronisierte Kopie deiner Daten in einer Datenbank auf diesem Computer. Du kannst dein GIS-Programm mit dieser Kopie verbinden und dann die **Geometrien** deiner Projekte, Orte, Massnahmen und Kontrollen bearbeiten. Der Begleiter sendet jede Änderung an die App.',
    'Alles andere wird in der App geändert (Zeilen erstellen und löschen, Felder ohne Geometrie bearbeiten).',
  ],
  signInHow:
    'Die Anmeldung öffnet den Browser. Erlaube sie dort, und der Begleiter erstellt die Kopie.',
  signedInAs: (user: { email: string; name: string }) =>
    `Angemeldet als ${user.email}${user.name !== '' && user.name !== user.email ? ` (${user.name})` : ''}`,
  sessionOnly:
    'Nur für diese Sitzung angemeldet: Dieser Computer hat keinen sicheren Ort, um die Anmeldung aufzubewahren, darum wird keine aufbewahrt. Melde dich erneut an, nachdem der Begleiter beendet wurde.',
  signOut: 'Abmelden',
  signedOut: 'Abgemeldet. Die lokale Datenbank bleibt, wo sie ist.',

  log: 'Log',
  nothingSaid: 'Der Agent hat noch nichts gesagt.',

  about: (app: {
    version: string
    electron: string
    node: string
    platform: string
  }) =>
    `PS GIS companion ${app.version} · Electron ${app.electron} · Node ${app.node} · ${app.platform}`,
  agent: (pid: number, startedAt: string) =>
    `Agent ${pid}, gestartet um ${startedAt}`,
  dataDir: (dir: string) => `Datenverzeichnis: ${dir}`,
  /** eine neuere Version als diese gibt es — eine Zeile, mit dem Link zu ihrem Installationsprogramm */
  updateReady: (version: string) => `Eine neue Version ist bereit: ${version}`,
  download: 'Herunterladen',
}
