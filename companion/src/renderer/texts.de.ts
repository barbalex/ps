import type { EditTable } from '../agent/protocol.ts'
import { GIS_SCHEMA, layersDone, saidLayers } from './format.ts'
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

  /** die wartenden Änderungen, in einer Datei behalten und aus einer zurückgeholt (Vorschlag, §10) */
  keepEdits: 'In einer Datei behalten',
  bringEdits: 'Änderungen aus einer Datei zurückholen…',
  /** was behalten wurde, und wo — sie warten hier weiter: Behalten ist nicht Entfernen */
  keptEdits: (count: number, path: string) =>
    `${count} ${count === 1 ? 'Änderung' : 'Änderungen'} behalten in ${path}. ${count === 1 ? 'Sie wartet' : 'Sie warten'} hier weiter aufs Senden.`,
  keptNothing: 'Nichts wartet darauf, behalten zu werden.',
  /** was aus einer Datei zurückkam: es wartet neu aufs Senden — und was sich nicht lesen liess */
  broughtBack: ({ kept, broken }: { kept: number; broken: number }) =>
    [
      kept === 0 ?
        'Keine Änderung wurde zurückgeholt.'
      : `${kept} ${kept === 1 ? 'Änderung wurde' : 'Änderungen wurden'} zurückgeholt — ${kept === 1 ? 'sie wartet' : 'sie warten'} aufs Senden.`,
      broken === 0 ? null : (
        `${broken} ${broken === 1 ? 'Änderung liess sich nicht lesen und wurde' : 'Änderungen liessen sich nicht lesen und wurden'} übergangen.`
      ),
    ]
      .filter((part) => part !== null)
      .join(' '),

  localData: 'Lokale Daten',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} auf diesem Computer — ${de.projects(projects)}, ${de.places(places)}`,
  dataOf: (whose: string) => `Das sind die Daten von ${whose}.`,
  projectCounts: (subprojects: number, places: number, chosen: number | null) =>
    [
      de.subprojects(subprojects),
      de.places(places),
      // wie viele davon das GIS anbietet (der Arbeitsvorrat) — nichts zu wählen, wo ein Projekt keine hat
      ...(subprojects === 0 ?
        []
      : [chosen === null ? de.allInGis : de.chosenInGis(chosen, subprojects)]),
    ].join(', '),
  removeData: 'Lokale Daten entfernen…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'Die lokalen Daten' : `Die Daten von ${whose}`} werden von diesem Computer entfernt: jedes Projekt und jeder Ort, und die Änderungen, die der Server noch nicht angenommen hat.`,
  /** was mit dem Entfernen verloren geht — der Weg, es zu behalten, steht danach, in der Rückfrage */
  removeLoses: (count: number) =>
    `${count} ${count === 1 ? 'Änderung' : 'Änderungen'}, die der Server nicht angenommen hat, ${count === 1 ? 'geht' : 'gehen'} damit verloren.`,
  removeAnew: 'Der Begleiter lädt deine Daten danach neu herunter.',
  removeKeeps:
    'Du bleibst angemeldet. Ein GIS-Programm, das mit dieser Datenbank verbunden ist, verliert seine Verbindung.',
  removeIt: 'Entfernen',
  removeDiscarding: (count: number) =>
    `Entfernen und ${count} ${count === 1 ? 'Änderung' : 'Änderungen'} verwerfen`,
  removed: 'Die lokalen Daten sind entfernt.',
  /** die Rückfrage, wo Änderungen verloren gingen: zuerst die Datei — der Desktop sagt wohin */
  removeKeepFirst: 'Zuerst in einer Datei behalten',
  /** …und wo kein Agent dient, also nichts von hier aus behalten werden kann */
  removeKeepHow: (signedIn: boolean) =>
    signedIn ?
      'Um sie in einer Datei zu behalten, starte zuerst den Agenten.'
    : 'Um sie in einer Datei zu behalten, melde dich zuerst an.',

  /** der Arbeitsvorrat: welche Teilprojekte eines Projekts das GIS anbietet (agent/workingSet.ts) — in apflora ist ein Teilprojekt eine Art. Nichts wird weniger heruntergeladen: die Zeilen bleiben, es werden weniger Layer */
  allInGis: 'alle im GIS',
  chosenInGis: (chosen: number, of: number) => `${chosen} von ${of} im GIS`,
  /** die Schaltfläche neben einem Projekt in der Karte der lokalen Daten, wo ein Agent dient */
  chooseSubprojects: 'Teilprojekte wählen…',
  /** was eine Wahl bedeutet: gesagt in der Auswahl, unter dem Eingefügten */
  choiceWhat:
    'Das GIS bietet nur die Layer der gewählten Teilprojekte. Die Layer der anderen verlassen es — ein QGIS-Projekt, das sie gespeichert hat, verliert sie, bis sie wieder gewählt sind. Nichts wird gelöscht, und Bearbeitungen werden trotzdem gesendet.',
  /** die Auswahl der Teilprojekte eines Projekts (SubprojectPicker.tsx) */
  readingSubprojects: 'Die Teilprojekte werden gelesen…',
  inTheGis: 'Teilprojekte im GIS',
  search: 'Nach Namen suchen',
  noneFound: 'Kein Teilprojekt dieses Projekts heisst so.',
  chooseAll: 'Alle',
  chooseNone: 'Keine',
  /** …von denen, die die Suche auflistet */
  chooseFound: (count: number) => `Die ${count} gefundenen wählen`,
  /** der Weg für eine Liste von Namen — eine Artenliste: eingefügt, einen pro Zeile, jeder mit seinem ganzen Namen getroffen */
  pasteNames: 'Namen einfügen, einen pro Zeile',
  chooseThem: 'Sie wählen',
  pasted: (found: number, notFound: string[]) =>
    [
      `${found} Teilprojekt${found === 1 ? '' : 'e'} gewählt.`,
      notFound.length === 0 ? null : `Nicht gefunden: ${notFound.join(', ')}.`,
    ]
      .filter((part) => part !== null)
      .join(' '),
  chosenOf: (chosen: number, of: number) => `${chosen} von ${of} gewählt`,
  apply: 'Anwenden',
  cancel: 'Abbrechen',
  /** wozu eine Wahl kam — der Hinweis, sobald sie gemacht ist */
  choiceMade: (what: {
    chosen: number | null
    of: number
    dropped: number
    created: number
  }) =>
    what.chosen === null ?
      `Jedes Teilprojekt des Projekts ist wieder im GIS${what.created === 0 ? '' : ` — ${layersDone(what.created, 'Layer gemacht', 'Layer gemacht')}`}.`
    : `${what.chosen} von ${what.of} Teilprojekten im GIS${saidLayers([
        what.dropped === 0 ?
          null
        : layersDone(what.dropped, 'Layer weg', 'Layer weg'),
        what.created === 0 ?
          null
        : layersDone(what.created, 'Layer gemacht', 'Layer gemacht'),
      ])}.`,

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

  /** ob der Begleiter mit dem Computer startet — standardmäßig aus, deine Wahl (Vorschlag, §6) */
  startWithComputer: 'Mit dem Computer starten',
  /** was es heisst: der Begleiter läuft bei jeder Anmeldung — ungesehen, wo es ein Symbol für ihn gibt */
  startWithComputerHow: (tray: boolean) =>
    tray ?
      'Bei jeder Anmeldung startet der Begleiter und synchronisiert im Hintergrund; sein Fenster bleibt zu und öffnet sich über sein Symbol.'
    : 'Bei jeder Anmeldung startet der Begleiter in einem Fenster und synchronisiert.',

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

  /** der Bericht für alle, die jemanden unterstützen (Vorschlag, §10): kopiert, nie gezeigt */
  copyDiagnostics: 'Diagnose für den Support kopieren',
  diagnosticsWhat:
    'Versionen, der Stand der Synchronisierung und das Ende des Logs — kein Token, keine Geometrie, keine Daten einer Zeile.',
  diagnosticsCopied: 'Die Diagnose ist in der Zwischenablage.',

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
  /** wo der Server ein Shape verweigert hat und keine neuere Version bekannt ist: der Weg zu den Releases des Repositoriums */
  newestRelease: 'Neueste Version',
}
