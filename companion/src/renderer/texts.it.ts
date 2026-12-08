import type { EditTable } from '../agent/protocol.ts'
import { GIS_SCHEMA, layersDone, saidLayers } from './format.ts'
import { TESTERS_GUIDES } from './guides.ts'
import type { Texts } from './texts.ts'

/**
 * Every word the window says — Italian: the English (texts.ts) in full, typed
 * against it, so that a word missing or mistyped does not compile. Written
 * in the app's words where it has them (src/i18n/it.json), and it says tu.
 * The steps for QGIS name QGIS's own labels, read off its Italian translation
 * (3.40) — where it left one half translated, as it shows it.
 */
export const it: Texts = {
  title: 'PS GIS companion',
  loading: 'Lettura dello stato del compagno…',
  noBridge:
    'Questa finestra appartiene al compagno desktop e non serve da sola: viene aperta da `npm run desktop` (README).',
  againIn: (seconds: number) => `un nuovo avvio tra ${seconds} s`,

  noStatus: {
    starting:
      'L’agente si avvia: accede, apre il database locale e sincronizza.',
    stopping: 'L’agente si arresta: il database locale si chiude con lui.',
    stopped:
      'L’agente è arrestato. Il database locale è chiuso e nessun GIS può connettersi finché non viene riavviato.',
    refused: 'L’agente non si è avviato e non viene riavviato da solo.',
    restarting:
      'L’agente è scomparso. Viene riavviato da solo, ogni volta dopo una pausa più lunga.',
    failed:
      'L’agente è scomparso troppe volte e non viene riavviato da solo. Riavvialo da qui o dall’icona del compagno.',
  },

  sync: 'Sincronizzazione',
  progress: 'Avanzamento',
  stages: (applied: number, of: number) =>
    `${applied} pass${applied === 1 ? 'o' : 'i'} su ${of} applicat${applied === 1 ? 'o' : 'i'}`,
  errors: 'Errori',
  none: 'nessuno',
  errorsOf: (count: number, last: string | null) =>
    `${count} — l’ultimo: ${last ?? 'senza dire cosa'}`,
  service: 'Servizio',
  serviceRetrying: (restarts: number, inSeconds: number) =>
    `non raggiunto; la sincronizzazione è stata riavviata ${restarts} volte finora, la prossima tra ${inSeconds} s`,
  serviceRestarted: (restarts: number) =>
    `non è stato raggiunto; la sincronizzazione è stata riavviata ${restarts} volte`,
  scope: 'Ambito',
  scopeNotYet: 'non ancora confrontato con il server',
  scopeError: (at: string, error: string) =>
    `confrontato alle ${at}, senza successo: ${error}`,
  scopeAt: (at: string) => `confrontato alle ${at}`,
  scopeNothingLeft: (at: string) =>
    `confrontato alle ${at}: nulla è uscito dalla tua portata`,
  scopeLeft: (at: string, what: string) =>
    `confrontato alle ${at}: uscito dalla tua portata e rimosso in locale — ${what}`,
  projects: (count: number) => `${count} progett${count === 1 ? 'o' : 'i'}`,
  subprojects: (count: number) =>
    `${count} sottoprogett${count === 1 ? 'o' : 'i'}`,
  places: (count: number) => `${count} luogh${count === 1 ? 'o' : 'i'}`,
  clients: 'Programmi GIS',
  clientsWaiting: (since: string) =>
    `la sincronizzazione aspetta dalle ${since} la fine di una lettura di un programma GIS`,
  clientsFailed: (failures: number, last: string | null) =>
    `${failures} transizion${failures === 1 ? 'e' : 'i'} dell’agente ${failures === 1 ? 'è' : 'sono'} fallit${failures === 1 ? 'a' : 'e'} per un programma GIS — l’ultima: ${last ?? 'senza dire cosa'}`,
  clientsQuiet: 'nessuno trattiene la sincronizzazione',

  edits: 'Modifiche',
  pending: (count: number, paused: boolean) =>
    `${count} in attesa di invio${paused ? ` — trattenut${count === 1 ? 'a' : 'e'} durante la pausa` : ''}`,
  sent: (count: number) =>
    `${count} inviat${count === 1 ? 'a' : 'e'}, in attesa ${count === 1 ? 'della riga' : 'delle righe'} del server`,
  rejected: (count: number) =>
    `${count} rifiutat${count === 1 ? 'a' : 'e'} dal server`,
  editOf: (table: EditTable) =>
    ({
      projects: 'l’area del progetto',
      places: 'il luogo',
      actions: 'l’azione',
      checks: 'il controllo',
    })[table],
  editSince: (at: string) => `in attesa, dalle ${at}`,
  editSent: (at: string) => `inviata alle ${at}, in attesa della riga dell’app`,
  editRefused: 'rifiutata dal server',
  moreEdits: (count: number) =>
    `${count} altr${count === 1 ? 'a' : 'e'} non mostrat${count === 1 ? 'a' : 'e'} — le più vecchie`,
  copyGeometry: 'Copia geometria',
  geometryCopied: 'La geometria è negli appunti, come GeoJSON.',
  discard: 'Scarta',
  discardAsk: 'La sua geometria va persa — copiala prima per conservarla.',
  discardIt: 'Sì, scarta',
  keepIt: 'Conserva',
  discarded: 'La modifica rifiutata è stata scartata.',

  /** le modifiche in attesa, conservate in un file e riportate da un file (proposta, §10) */
  keepEdits: 'Conservale in un file',
  bringEdits: 'Riporta modifiche da un file…',
  /** cosa è stato conservato, e dove — aspettano ancora qui: conservare non è rimuovere */
  keptEdits: (count: number, path: string) =>
    `${count} modific${count === 1 ? 'a conservata' : 'he conservate'} in ${path}. ${count === 1 ? 'Aspetta' : 'Aspettano'} ancora qui di essere inviat${count === 1 ? 'a' : 'e'}.`,
  keptNothing: 'Non c’è nulla da conservare.',
  /** cosa è tornato da un file: aspetta di essere inviato di nuovo — e cosa non si è potuto leggere */
  broughtBack: ({ kept, broken }: { kept: number; broken: number }) =>
    [
      kept === 0 ?
        'Nessuna modifica è stata riportata.'
      : `${kept} modific${kept === 1 ? 'a è stata riportata — aspetta' : 'he sono state riportate — aspettano'} di essere inviat${kept === 1 ? 'a' : 'e'}.`,
      broken === 0 ? null : (
        `${broken} modific${broken === 1 ? 'a non si è potuta leggere ed è stata' : 'he non si sono potute leggere e sono state'} lasciat${broken === 1 ? 'a' : 'e'} da parte.`
      ),
    ]
      .filter((part) => part !== null)
      .join(' '),

  localData: 'Dati locali',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} su questo computer — ${it.projects(projects)}, ${it.places(places)}`,
  dataOf: (whose: string) => `Questi sono i dati di ${whose}.`,
  projectCounts: (subprojects: number, places: number, chosen: number | null) =>
    [
      it.subprojects(subprojects),
      it.places(places),
      // quanti di questi il GIS offre (l’insieme di lavoro) — niente da scegliere dove un progetto non ne ha
      ...(subprojects === 0 ?
        []
      : [chosen === null ? it.allInGis : it.chosenInGis(chosen, subprojects)]),
    ].join(', '),
  removeData: 'Rimuovi i dati locali…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'I dati locali' : `I dati di ${whose}`} vengono rimossi da questo computer: ogni progetto e ogni luogo, e le modifiche che il server non ha ancora accettato.`,
  /** cosa si perde con la rimozione — il modo di conservarlo è detto subito dopo, nella richiesta */
  removeLoses: (count: number) =>
    `${count} modific${count === 1 ? 'a' : 'he'} che il server non ha accettato ${count === 1 ? 'va' : 'vanno'} ${count === 1 ? 'persa' : 'perse'} con la rimozione.`,
  removeAnew: 'Il compagno scarica di nuovo i tuoi dati.',
  removeKeeps:
    'Resti connesso. Un programma GIS connesso a questo database perde la connessione.',
  removeIt: 'Rimuovi',
  removeDiscarding: (count: number) =>
    `Rimuovi, scartando ${count} modific${count === 1 ? 'a' : 'he'}`,
  removed: 'I dati locali sono stati rimossi.',
  /** la richiesta, dove delle modifiche andrebbero perse: prima il file — il desktop dice dove */
  removeKeepFirst: 'Conservale prima in un file',
  /** …e dove nessun agente serve, quindi da qui non si può conservare nulla */
  removeKeepHow: (signedIn: boolean) =>
    signedIn ?
      'Per conservarle in un file, avvia prima l’agente.'
    : 'Per conservarle in un file, accedi prima.',

  /** l’insieme di lavoro: quali sottoprogetti di un progetto il GIS offre (agent/workingSet.ts) — in apflora un sottoprogetto è una specie. Nulla viene scaricato di meno: le righe restano, i layer sono meno */
  allInGis: 'tutti nel GIS',
  chosenInGis: (chosen: number, of: number) => `${chosen} di ${of} nel GIS`,
  /** il pulsante accanto a un progetto nella carta dei dati locali, dove un agente serve */
  chooseSubprojects: 'Scegli i sottoprogetti…',
  /** cosa significa una scelta: detto nella selezione, sotto quanto incollato */
  choiceWhat:
    'Il GIS offre solo i layer dei sottoprogetti scelti. I layer degli altri lo lasciano — un progetto QGIS che li ha salvati li perde finché non vengono scelti di nuovo. Nulla viene cancellato e le modifiche vengono inviate comunque.',
  /** la selezione dei sottoprogetti di un progetto (SubprojectPicker.tsx) */
  readingSubprojects: 'Lettura dei sottoprogetti…',
  inTheGis: 'Sottoprogetti nel GIS',
  search: 'Cerca per nome',
  noneFound: 'Nessun sottoprogetto di questo progetto si chiama così.',
  chooseAll: 'Tutti',
  chooseNone: 'Nessuno',
  /** …di quelli che la ricerca elenca */
  chooseFound: (count: number) => `Scegli i ${count} trovati`,
  /** la via per una lista di nomi — una lista di specie: incollata, uno per riga, ognuno riconosciuto sul nome intero */
  pasteNames: 'Incolla dei nomi, uno per riga',
  chooseThem: 'Sceglierli',
  pasted: (found: number, notFound: string[]) =>
    [
      `${found} sottoprogett${found === 1 ? 'o scelto' : 'i scelti'}.`,
      notFound.length === 0 ?
        null
      : `${notFound.length === 1 ? 'Non trovato' : 'Non trovati'}: ${notFound.join(', ')}.`,
    ]
      .filter((part) => part !== null)
      .join(' '),
  chosenOf: (chosen: number, of: number) =>
    `${chosen} di ${of} scelt${chosen === 1 ? 'o' : 'i'}`,
  apply: 'Applica',
  cancel: 'Annulla',
  /** cosa è venuto da una scelta — l’avviso appena è fatta */
  choiceMade: (what: {
    chosen: number | null
    of: number
    dropped: number
    created: number
  }) =>
    what.chosen === null ?
      `Ogni sottoprogetto del progetto è di nuovo nel GIS${what.created === 0 ? '' : ` — ${layersDone(what.created, 'layer fatto', 'layer fatti')}`}.`
    : `${what.chosen} di ${what.of} sottoprogetti nel GIS${saidLayers([
        what.dropped === 0 ?
          null
        : layersDone(what.dropped, 'layer tolto', 'layer tolti'),
        what.created === 0 ?
          null
        : layersDone(what.created, 'layer fatto', 'layer fatti'),
      ])}.`,

  connections: 'Connessioni',
  inUse: (active: number, max: number, queued: number) =>
    `${active} di ${max} in uso, ${queued} in attesa`,
  host: 'Host',
  port: 'Porta',
  database: 'Database',
  user: 'Utente',
  password: 'Password',
  copy: 'Copia stringa di connessione',
  copied: 'La stringa di connessione è negli appunti.',
  notCopied: 'Non è stato possibile copiare la stringa di connessione.',

  inQgis: 'In QGIS',
  qgisSteps: [
    'Layer ▸ Aggiungi Layer ▸ Aggiungi Layer PostGIS…, poi Nuovo.',
    'Nella finestra di connessione, campo per campo:',
    `Prova Connessione, poi OK. Connetti, apri lo schema ${GIS_SCHEMA}, spunta i layer, poi Aggiungi.`,
    'QGIS prende da solo la chiave di ogni layer — la prima colonna. Dove viene chiesta una Chiave primaria, è quella indicata accanto al layer.',
    'Oppure nel pannello Browser: PostgreSQL, la connessione, lo schema, doppio clic su un layer.',
  ],
  qgisWindowAt: 1,
  qgisWindow: [
    ['Nome', 'come vuoi'],
    ['Servizio', 'lascialo vuoto'],
    ['Host, Porta, Database', 'i tre valori qui sopra'],
    ['Modalità SSL', 'lascialo su prefer'],
    ['sessione ROLE', 'lascia com’è'],
    [
      'Autenticazione',
      'la scheda Base: Nome Utente e Password come qui sopra, con Memorizza spuntato per entrambi — altrimenti QGIS li chiede a ogni avvio',
    ],
    ['Le caselle di spunta', 'come sono'],
  ],
  layersHow:
    'Un layer per progetto, sottoprogetto e livello del luogo, nominato come li nomina l’app: il progetto, poi il sottoprogetto, poi il livello, poi la forma — apflora_migrated_abies_alba_mill_populations_points, apflora_migrated_abies_alba_mill_population_actions_points, apflora_migrated_abies_alba_mill_population_checks_points. Le aree dei progetti sono projects.',
  layersHere: 'I layer di questo database:',
  key: (column: string) => `chiave ${column}`,
  fromGis:
    'Dal GIS si modificano solo le geometrie; ogni modifica va nell’app e compare sotto «Modifiche». Gli altri schemi sono quelli del compagno.',
  otherGis:
    'ArcGIS Pro non è ancora stato testato con questo compagno, ma supponiamo che funzioni. Se possiedi ArcGIS Pro, dicci se funziona o come fallisce.',
  tryIt: 'La guida al test spiega come:',
  testersGuide: TESTERS_GUIDES,

  pause: 'Metti in pausa la sincronizzazione',
  resume: 'Riprendi la sincronizzazione',
  restart: 'Riavvia l’agente',
  openData: 'Apri la directory dei dati',

  /** se il compagno si avvia con il computer — no per impostazione predefinita, scelta tua (proposta, §6) */
  startWithComputer: 'Avvia con il computer',
  /** cosa significa: il compagno lavora ad ogni accesso — senza farsi vedere, dove ha un’icona */
  startWithComputerHow: (tray: boolean) =>
    tray ?
      'Ad ogni accesso il compagno si avvia e si sincronizza in background; la sua finestra resta chiusa e si apre dalla sua icona.'
    : 'Ad ogni accesso il compagno si avvia in una finestra e si sincronizza.',

  signIn: 'Accedi',
  signingIn: 'Accesso in corso…',
  waitingForBrowser:
    'Il browser è aperto sulla pagina di accesso. Completa l’accesso lì — il compagno rinuncia dopo cinque minuti.',
  whatItIs: [
    'Questo compagno ti permette di modificare le geometrie di promote-species.app («l’app») nel tuo programma GIS.',
    'Il compagno mantiene una copia dei tuoi dati, sincronizzata di continuo, in un database su questo computer. Puoi collegare il tuo GIS a quella copia, poi modificare le **geometrie** dei tuoi progetti, luoghi, azioni e controlli. Il compagno invia ogni modifica all’app.',
    'Tutto il resto si modifica nell’app (creare e eliminare righe, modificare i campi diversi dalla geometria).',
  ],
  signInHow:
    'L’accesso apre il browser. Autorizzalo lì, e il compagno crea la copia.',
  signedInAs: (user: { email: string; name: string }) =>
    `Connesso come ${user.email}${user.name !== '' && user.name !== user.email ? ` (${user.name})` : ''}`,
  sessionOnly:
    'Connesso solo per questa sessione: questo computer non ha un luogo sicuro in cui conservare l’accesso, quindi nulla viene conservato. Accedi di nuovo dopo che il compagno è stato chiuso.',
  signOut: 'Disconnetti',
  signedOut: 'Disconnesso. Il database locale resta dov’è.',

  log: 'Log',
  nothingSaid: 'L’agente non ha ancora detto nulla.',

  /** il rapporto per chi aiuta un utente (proposta, §10): copiato, mai mostrato */
  copyDiagnostics: 'Copia la diagnostica per l’assistenza',
  diagnosticsWhat:
    'Versioni, lo stato della sincronizzazione e la fine del log — nessun token, nessuna geometria, nessun dato di una riga.',
  diagnosticsCopied: 'La diagnostica è negli appunti.',

  about: (app: {
    version: string
    electron: string
    node: string
    platform: string
  }) =>
    `PS GIS companion ${app.version} · Electron ${app.electron} · Node ${app.node} · ${app.platform}`,
  agent: (pid: number, startedAt: string) =>
    `Agente ${pid}, avviato alle ${startedAt}`,
  dataDir: (dir: string) => `Directory dei dati: ${dir}`,
  /** esiste una versione più recente di questa — una riga, con il collegamento al suo programma di installazione */
  updateReady: (version: string) => `Un aggiornamento è pronto: ${version}`,
  download: 'Scarica',
  /** dove il server ha rifiutato una forma (shape) e non è nota una versione più recente: la via alle versioni del repository */
  newestRelease: 'Versione più recente',
}
