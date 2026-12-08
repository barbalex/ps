import type { SignedOutWhy } from './identity.ts'
import type { Phase, SupervisorView } from './supervisor.ts'

/**
 * The agent's state in words — the tray's tooltip, the tray's menu and the
 * window's headline all say it the same way. Pure: the window imports it
 * too (src/renderer/), so it reads nothing of Electron.
 *
 * And the language it is said in: the companion speaks German, English,
 * French and Italian, as the app does. One process speaks one language, set
 * once before anything is said — index.ts sets it for the main process,
 * main.tsx for the window —, and nothing else decides one. English is what
 * every other language is written against, and what is said where none is.
 * The words of the main process are the app's own where it has them (its
 * message catalogs, src/i18n/): Ort, Kontrolle, Massnahme; lieu, contrôle;
 * luogo, controllo — and it says du, tu, tu, as the app does.
 */

export const APP_NAME = 'PS GIS companion'

/** the languages the companion speaks */
export const LANGUAGES = ['en', 'de', 'fr', 'it'] as const
export type Language = (typeof LANGUAGES)[number]

const isLanguage = (value: string): value is Language =>
  (LANGUAGES as readonly string[]).includes(value)

/** the language a locale names, where it is one of the four — null where it names none */
const named = (locale: string): Language | null => {
  const first = locale.trim().toLowerCase().split(/[-_.@]/, 1)[0] ?? ''
  return first === 'gsw' ? 'de' : isLanguage(first) ? first : null
}

/**
 * The language of a locale, as the desktop (Electron's app.getLocale()) and
 * a browser (navigator.language) name one — "de", "de-CH", "de_DE.UTF-8",
 * "gsw": by its first part. Swiss German reads German; what is none of the
 * four reads English.
 */
export const languageOf = (locale: string): Language => named(locale) ?? 'en'

/**
 * The language of a list of locales, as a browser names its languages for
 * every page (Accept-Language: "de-CH,de;q=0.9,en;q=0.8"): the first on the
 * list that is one of the four, and English where none is — as the auth
 * server chooses for the consent page (desktopSignInCore.mjs).
 */
export const firstLanguageOf = (locales: string): Language => {
  for (const locale of locales.split(',')) {
    const language = named(locale.split(';')[0] ?? '')
    if (language !== null) return language
  }
  return 'en'
}

let speaking: Language = 'en'
const following = new Set<(language: Language) => void>()

/**
 * The language this process speaks from now on — said before anything is
 * said in it. The window says it twice: what its browser says, at once, so
 * that no desktop is shown English first; then what the main process
 * decided (CompanionView.app.language), which is the same unless
 * PS_LANGUAGE overrode it.
 */
export const speak = (language: Language): void => {
  if (language === speaking) return
  speaking = language
  for (const tell of [...following]) tell(language)
}

/** the language spoken now */
export const speakingNow = (): Language => speaking

/** what has words of its own — told whenever the language changes */
export const whenSpeaking = (tell: (language: Language) => void): void => {
  following.add(tell)
}

/** a thing in every language — a sentence, or a function that says one */
export type InLanguages<T = string> = Record<Language, T>

/** the thing, in the language spoken */
export const inLanguage = <T>(inLanguages: InLanguages<T>): T =>
  inLanguages[speaking]

/** how a state looks in the window: its colour, and whether anything is wrong */
export type StateKind = 'busy' | 'ok' | 'paused' | 'gone' | 'bad'

export const stateKind = ({ phase, status }: SupervisorView): StateKind => {
  switch (phase) {
    case 'starting':
    case 'stopping':
      return 'busy'
    case 'running':
      if (status === null) return 'busy'
    // waiting for the service to come back is wrong, and shown so
    if (status.sync.retryAt !== null) return 'bad'
    // the server refused a shape: out of step with it — an update is due
    if (status.sync.refused !== null) return 'bad'
    if (
        status.sync.applied &&
        status.sync.upToDate &&
        status.sync.errors === 0
      )
        return 'ok'
      return status.sync.errors === 0 ? 'busy' : 'bad'
    case 'paused':
      return 'paused'
    case 'stopped':
    case 'signedOut':
      return 'gone'
    case 'refused':
    case 'failed':
      return 'bad'
    case 'restarting':
      return 'bad'
  }
}

/** the states a word says alone; running depends on the status (below) */
const words: Record<Exclude<Phase, 'running'>, InLanguages> = {
  starting: { en: 'Starting', de: 'Startet', fr: 'Démarrage', it: 'Avvio' },
  stopping: {
    en: 'Stopping',
    de: 'Wird beendet',
    fr: 'Arrêt en cours',
    it: 'Arresto in corso',
  },
  stopped: { en: 'Stopped', de: 'Beendet', fr: 'Arrêté', it: 'Arrestato' },
  signedOut: {
    en: 'Signed out',
    de: 'Abgemeldet',
    fr: 'Déconnecté',
    it: 'Disconnesso',
  },
  paused: { en: 'Paused', de: 'Pausiert', fr: 'En pause', it: 'In pausa' },
  refused: {
    en: 'Not started',
    de: 'Nicht gestartet',
    fr: 'Pas démarré',
    it: 'Non avviato',
  },
  restarting: {
    en: 'Restarting',
    de: 'Wird neu gestartet',
    fr: 'Redémarrage',
    it: 'Riavvio',
  },
  failed: {
    en: 'Failed',
    de: 'Fehlgeschlagen',
    fr: 'Échec',
    it: 'Non riuscito',
  },
}

const running: InLanguages = {
  en: 'Running',
  de: 'Läuft',
  fr: 'En cours',
  it: 'In esecuzione',
}

/** the sync service (Electric) was not reached; the sync waits for it */
const waiting: InLanguages = {
  en: 'Waiting for the service',
  de: 'Wartet auf den Dienst',
  fr: 'En attente du service',
  it: 'In attesa del servizio',
}

/** the sync's stages are its steps, in the order the foreign keys allow */
const syncing: InLanguages<(applied: number, of: number) => string> = {
  en: (applied, of) => `Syncing — ${applied} of ${of} stages`,
  de: (applied, of) => `Synchronisiert — ${applied} von ${of} Schritten`,
  fr: (applied, of) =>
    `Synchronisation — ${applied} étape${applied === 1 ? '' : 's'} sur ${of}`,
  it: (applied, of) =>
    `Sincronizzazione — ${applied} pass${applied === 1 ? 'o' : 'i'} su ${of}`,
}

const upToDate: InLanguages = {
  en: 'Up to date',
  de: 'Aktuell',
  fr: 'À jour',
  it: 'Aggiornato',
}

const catchingUp: InLanguages = {
  en: 'Catching up',
  de: 'Holt auf',
  fr: 'Rattrapage',
  it: 'In aggiornamento',
}

/**
 * The server refused a shape — 403, which it answers only where a request is
 * not what its shape definitions allow: the companion is out of step with the
 * server, and nothing it tries again changes that (local-postgis-sync-
 * proposal.md, §13). What is asked of the user is an update.
 */
const updateNeeded: InLanguages = {
  en: 'Update needed',
  de: 'Aktualisierung nötig',
  fr: 'Mise à jour nécessaire',
  it: 'Aggiornamento necessario',
}

/** why the server refused the data: the line under the badge, where the window adds the way to the newest release */
export const refusedWhy = (table: string): string =>
  inLanguage({
    en: (table: string) =>
      `The server refused the data of ${table}: this companion asks for it in a form the server does not give. Update the companion — the edits that wait here stay.`,
    de: (table: string) =>
      `Der Server hat die Daten von ${table} verweigert: Dieser Begleiter verlangt sie in einer Form, die der Server nicht gibt. Aktualisiere den Begleiter — die hier wartenden Bearbeitungen bleiben.`,
    fr: (table: string) =>
      `Le serveur a refusé les données de ${table}: ce compagnon les demande sous une forme qu’il ne donne pas. Met à jour le compagnon — les modifications qui attendent ici restent.`,
    it: (table: string) =>
      `Il server ha rifiutato i dati di ${table}: questo compagno li chiede in una forma che non dà. Aggiorna il compagno — le modifiche che aspettano qui restano.`,
  })(table)

/** the agent's state in a word or two — the window's badge */
export const stateWord = ({ phase, status }: SupervisorView): string => {
  switch (phase) {
    case 'running':
      if (status === null) return inLanguage(running)
      if (status.sync.retryAt !== null) return inLanguage(waiting)
      if (status.sync.refused !== null) return inLanguage(updateNeeded)
      if (!status.sync.applied) {
        return inLanguage(syncing)(
          status.sync.appliedStages,
          status.sync.stages,
        )
      }
      return inLanguage(status.sync.upToDate ? upToDate : catchingUp)
    default:
      return inLanguage(words[phase])
  }
}

/** why the agent is not started again, or comes again, where it did not say */
const whys: InLanguages = {
  en: 'without saying why',
  de: 'ohne Grund anzugeben',
  fr: 'sans dire pourquoi',
  it: 'senza dire perché',
}
const wentAway: InLanguages = {
  en: 'it went away',
  de: 'es ist verschwunden',
  fr: 'il a disparu',
  it: 'è scomparso',
}

/**
 * Why the state is what it is — the agent's own words where it said, the
 * supervisor's where it did not. The window shows it as a line of its own
 * under its badge (a reason is a sentence, and a badge is cut short); the
 * tray's menu puts it behind the state.
 */
export const stateWhy = ({
  phase,
  reason,
  status,
}: SupervisorView): string | null => {
  if (reason !== null) return reason
  // a running agent whose shape the server refused: said while it is
  const refused =
    phase === 'running' ? (status?.sync.refused ?? null) : null
  if (refused !== null) return refusedWhy(refused.table)
  switch (phase) {
    case 'refused':
    case 'failed':
      return inLanguage(whys)
    case 'restarting':
      return inLanguage(wentAway)
    default:
      return null
  }
}

/** the agent's state in a line — the tray's */
export const stateLine = (view: SupervisorView): string => {
  const why = stateWhy(view)
  if (why === null) return stateWord(view)
  return view.phase === 'refused' ||
    view.phase === 'failed' ||
    view.phase === 'signedOut' ?
    `${stateWord(view)}: ${why}`
  : `${stateWord(view)} — ${why}`
}

/**
 * Why nobody is signed in — the same sentence wherever it is shown, in the
 * agent's own words where it was the one to learn it.
 */
export const signedOutWhy = (why: SignedOutWhy): string => {
  switch (why) {
    case 'never':
      return inLanguage({
        en: 'Nobody is signed in on this computer.',
        de: 'Auf diesem Computer ist niemand angemeldet.',
        fr: 'Personne n’est connecté sur cet ordinateur.',
        it: 'Nessuno è connesso su questo computer.',
      })
    case 'signed-out':
      return inLanguage({
        en: 'You signed out here.',
        de: 'Du hast dich hier abgemeldet.',
        fr: 'Tu as choisi de te déconnecter ici.',
        it: 'Ti sei disconnesso qui.',
      })
    case 'ended':
      return inLanguage({
        en: 'The sign-in ended: it was ended in the app’s settings, the password changed, or the companion was not used for ninety days.',
        de: 'Die Anmeldung ist beendet: Sie wurde in den Einstellungen der App beendet, das Passwort wurde geändert oder der Begleiter wurde neunzig Tage lang nicht benutzt.',
        fr: 'La connexion a pris fin: elle a été terminée dans les paramètres de l’application, le mot de passe a changé, ou le compagnon n’a pas été utilisé pendant quatre-vingt-dix jours.',
        it: 'L’accesso è terminato: è stato terminato nelle impostazioni dell’app, la password è cambiata oppure il compagno non è stato usato per novanta giorni.',
      })
    case 'unreadable':
      return inLanguage({
        en: 'The sign-in was kept for this computer and could not be read — the operating system’s key changed. Sign in again.',
        de: 'Die Anmeldung wurde für diesen Computer gespeichert und konnte nicht gelesen werden — der Schlüssel des Betriebssystems hat sich geändert. Melde dich erneut an.',
        fr: 'La connexion avait été gardée pour cet ordinateur et n’a pas pu être lue — la clé du système d’exploitation a changé. Connecte-toi à nouveau.',
        it: 'L’accesso era stato salvato per questo computer e non è stato possibile leggerlo — la chiave del sistema operativo è cambiata. Accedi di nuovo.',
      })
  }
}
