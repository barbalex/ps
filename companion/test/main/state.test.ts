import { afterEach, describe, expect, it } from 'vitest'

import { menuOf, tooltipOf } from '../../src/main/menu.ts'
import type { Phase, SupervisorView } from '../../src/main/supervisor.ts'
import {
  APP_NAME,
  LANGUAGES,
  inLanguage,
  languageOf,
  refusedWhy,
  signedOutWhy,
  speak,
  speakingNow,
  stateKind,
  stateLine,
  stateWhy,
  stateWord,
  whenSpeaking,
  type Language,
} from '../../src/main/state.ts'
import { aStatus } from '../statusFixture.ts'

// What the tray says, and the window's headline: one wording for both, and
// nothing of Electron in it.

const view = (
  phase: Phase,
  changes: Partial<SupervisorView> = {},
): SupervisorView => ({
  phase,
  reason: null,
  retryAt: null,
  restarts: 0,
  status: null,
  ...changes,
})

/** a running agent whose sync the server refused for one table (§13) */
const refusedFor = (table: string): SupervisorView =>
  view('running', {
    status: aStatus({
      sync: {
        ...aStatus().sync,
        applied: false,
        appliedStages: 4,
        upToDate: false,
        refused: { table },
      },
    }),
  })

describe('the agent’s state in words', () => {
  it.each([
    [view('starting'), 'Starting'],
    [view('stopping'), 'Stopping'],
    [view('stopped'), 'Stopped'],
    [
      view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      'Signed out: Nobody is signed in on this computer.',
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'Paused'],
    [
      view('refused', { reason: 'set PS_PASSWORD to the password' }),
      'Not started: set PS_PASSWORD to the password',
    ],
    [view('refused'), 'Not started: without saying why'],
    [
      view('restarting', { reason: 'went away with code 1' }),
      'Restarting — went away with code 1',
    ],
    [view('restarting'), 'Restarting — it went away'],
    [
      view('failed', { reason: 'went away 6 times' }),
      'Failed: went away 6 times',
    ],
    [view('running'), 'Running'],
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, retryAt: 1_762_700_000 },
        }),
      }),
      'Waiting for the service',
    ],
    [
      view('running', {
        status: aStatus({
          sync: {
            ...aStatus().sync,
            applied: false,
            appliedStages: 3,
            upToDate: false,
          },
        }),
      }),
      'Syncing — 3 of 7 stages',
    ],
    [view('running', { status: aStatus() }), 'Up to date'],
    [
      view('running', {
        status: aStatus({ sync: { ...aStatus().sync, upToDate: false } }),
      }),
      'Catching up',
    ],
    // the server refused a shape: out of step with it, and nothing tried again
    [refusedFor('actions'), `Update needed — ${refusedWhy('actions')}`],
  ] as const)('%s is “%s”', (seen, line) => {
    expect(stateLine(seen)).toBe(line)
  })

  it.each([
    [view('starting'), 'busy'],
    [view('stopping'), 'busy'],
    [view('stopped'), 'gone'],
    [
      view('signedOut', { reason: 'You signed out here.' }),
      'gone',
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'paused'],
    [view('refused', { reason: 'no' }), 'bad'],
    [view('restarting', { reason: 'went away' }), 'bad'],
    [view('failed', { reason: 'went away' }), 'bad'],
    [view('running'), 'busy'],
    [view('running', { status: aStatus() }), 'ok'],
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, applied: false, upToDate: false },
        }),
      }),
      'busy',
    ],
    // waiting for the service to come back: wrong, and shown so
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, retryAt: 1_762_700_000 },
        }),
      }),
      'bad',
    ],
    [refusedFor('actions'), 'bad'],
  ] as const)('%s is %s', (seen, kind) => {
    expect(stateKind(seen)).toBe(kind)
  })
})

// The window's badge is the state alone, and the why stands under it: a
// reason is a sentence, and a badge is cut short. The tray's line is the
// two together.
describe('the window’s badge and the tray’s line', () => {
  it.each([
    [view('running', { status: aStatus() }), 'Up to date', null],
    [
      view('running', { status: aStatus({ paused: true }) }),
      'Up to date',
      null,
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'Paused', null],
    [view('stopped'), 'Stopped', null],
    [
      view('signedOut', { reason: signedOutWhy('ended') }),
      'Signed out',
      signedOutWhy('ended'),
    ],
    [
      view('refused', { reason: 'set PS_PASSWORD to the password' }),
      'Not started',
      'set PS_PASSWORD to the password',
    ],
    [view('refused'), 'Not started', 'without saying why'],
    [
      view('restarting', { reason: 'went away on SIGKILL' }),
      'Restarting',
      'went away on SIGKILL',
    ],
    [view('restarting'), 'Restarting', 'it went away'],
    [
      view('failed', { reason: 'went away 6 times' }),
      'Failed',
      'went away 6 times',
    ],
    [refusedFor('actions'), 'Update needed', refusedWhy('actions')],
  ] as const)('%s is %s, why %s', (seen, word, why) => {
    expect(stateWord(seen)).toBe(word)
    expect(stateWhy(seen)).toBe(why)
    expect(stateLine(seen)).toBe(
      // a fault of the agent's own is said with a colon; what it waits for, or
      // what is asked of the user, with a dash
      why === null ? word : (
        `${word}${seen.phase === 'restarting' || seen.phase === 'running' ? ' — ' : ': '}${why}`
      ),
    )
  })
})

describe('the tray', () => {
  it('says the state in its tooltip', () => {
    expect(tooltipOf(view('running', { status: aStatus() }))).toBe(
      `${APP_NAME} — up to date`,
    )
    expect(
      tooltipOf(view('paused', { status: aStatus({ paused: true }) })),
    ).toBe(`${APP_NAME} — paused`)
    expect(tooltipOf(view('stopped'))).toBe(`${APP_NAME} — stopped`)
    expect(
      tooltipOf(
        view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      ),
    ).toBe(`${APP_NAME} — signed out: nobody is signed in on this computer.`)
  })

  it('has the same entries whatever the state, enabled as it allows', () => {
    const running = view('running', { status: aStatus() })
    expect(menuOf(running)).toEqual([
      { id: 'show', label: 'Show window', enabled: true },
      { id: 'status', label: 'Up to date', enabled: false },
      { id: 'toggle', label: 'Pause syncing', enabled: true },
      { id: 'restart', label: 'Restart agent', enabled: true },
      { id: 'signOut', label: 'Sign out', enabled: true },
      { id: 'quit', label: 'Quit', enabled: true },
    ])

    const paused = view('paused', { status: aStatus({ paused: true }) })
    expect(menuOf(paused)[2]).toEqual({
      id: 'toggle',
      label: 'Resume syncing',
      enabled: true,
    })

    for (const phase of [
      'starting',
      'stopping',
      'stopped',
      'refused',
      'restarting',
      'failed',
    ] as const) {
      expect(
        menuOf(view(phase)).map((entry) => entry.id),
        phase,
      ).toEqual(['show', 'status', 'toggle', 'restart', 'signOut', 'quit'])
      expect(menuOf(view(phase))[2]?.label, phase).toBe('Pause syncing')
      expect(menuOf(view(phase))[2]?.enabled, phase).toBe(false)
    }
    expect(menuOf(view('starting'))[3]?.enabled).toBe(true)
    expect(menuOf(view('stopping'))[3]?.enabled).toBe(false)
    expect(menuOf(view('restarting'))[3]?.enabled).toBe(false)
    for (const phase of ['stopped', 'refused', 'failed'] as const) {
      expect(menuOf(view(phase))[3]?.enabled, phase).toBe(true)
    }
    // signing out ends the agent too: not while one ends or is about to come
    expect(menuOf(view('starting'))[4]?.enabled).toBe(true)
    expect(menuOf(view('stopping'))[4]?.enabled).toBe(false)
    expect(menuOf(view('restarting'))[4]?.enabled).toBe(false)
    for (const entry of menuOf(
      view('refused', { reason: 'set PS_PASSWORD' }),
    )) {
      expect(
        entry.enabled || entry.id === 'status' || entry.id === 'toggle',
      ).toBe(true)
    }
    expect(
      menuOf(view('refused', { reason: 'set PS_PASSWORD' }))[1]?.label,
    ).toBe('Not started: set PS_PASSWORD')
  })

  it('offers signing in where nobody is signed in, and nothing else to run', () => {
    expect(
      menuOf(
        view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      ),
    ).toEqual([
      { id: 'show', label: 'Show window', enabled: true },
      {
        id: 'status',
        label: 'Signed out: Nobody is signed in on this computer.',
        enabled: false,
      },
      { id: 'signIn', label: 'Sign in…', enabled: true },
      { id: 'quit', label: 'Quit', enabled: true },
    ])
  })
})

describe('why nobody is signed in', () => {
  it('is said the same wherever it is shown', () => {
    for (const why of [
      'never',
      'signed-out',
      'ended',
      'unreadable',
    ] as const) {
      expect(signedOutWhy(why)).toMatch(/^[A-Z].*\.$/)
    }
    expect(signedOutWhy('ended')).toContain('ninety days')
    expect(signedOutWhy('unreadable')).toContain('Sign in again')
  })
})

// The companion speaks four languages, one per process, set once. English is
// said until another is spoken — every test above is English —, so each of
// these speaks its language and says English again.
describe('the language spoken', () => {
  afterEach(() => speak('en'))

  it.each([
    ['de', 'de'],
    ['de-CH', 'de'],
    ['de_CH', 'de'],
    ['de_DE.UTF-8', 'de'],
    // Swiss German reads German
    ['gsw', 'de'],
    ['gsw-CH', 'de'],
    ['fr', 'fr'],
    ['fr-CH', 'fr'],
    ['it', 'it'],
    ['it-CH', 'it'],
    ['en', 'en'],
    ['en-US', 'en'],
    [' EN-gb ', 'en'],
    // what is none of the four reads English
    ['rm', 'en'],
    ['es', 'en'],
    ['', 'en'],
    ['und', 'en'],
  ] as const)('reads the locale “%s” as %s', (locale, language) => {
    expect(languageOf(locale)).toBe(language)
    expect(LANGUAGES).toContain(language)
  })

  it('is English until another is spoken, and what follows is told', () => {
    const told: Language[] = []
    whenSpeaking((language) => told.push(language))
    expect(speakingNow()).toBe('en')
    expect(inLanguage({ en: 1, de: 2, fr: 3, it: 4 })).toBe(1)
    speak('de')
    expect(speakingNow()).toBe('de')
    expect(told).toEqual(['de'])
    expect(inLanguage({ en: 1, de: 2, fr: 3, it: 4 })).toBe(2)
    // the same language again is no change
    speak('de')
    expect(told).toEqual(['de'])
    speak('fr')
    expect(inLanguage({ en: 1, de: 2, fr: 3, it: 4 })).toBe(3)
    expect(told).toEqual(['de', 'fr'])
  })
})

/** a view, and its line in German, French and Italian */
const saying = (
  seen: SupervisorView,
  de: string,
  fr: string,
  it: string,
): [SupervisorView, Record<Exclude<Language, 'en'>, string>] => [
  seen,
  { de, fr, it },
]

describe('the state in German, French and Italian', () => {
  afterEach(() => speak('en'))

  const lines = [
    saying(view('starting'), 'Startet', 'Démarrage', 'Avvio'),
    saying(
      view('stopping'),
      'Wird beendet',
      'Arrêt en cours',
      'Arresto in corso',
    ),
    saying(view('stopped'), 'Beendet', 'Arrêté', 'Arrestato'),
    saying(view('signedOut'), 'Abgemeldet', 'Déconnecté', 'Disconnesso'),
    saying(
      view('paused', { status: aStatus({ paused: true }) }),
      'Pausiert',
      'En pause',
      'In pausa',
    ),
    // the agent’s own reason stands as it came, whatever the language
    saying(
      view('refused', { reason: 'set PS_PASSWORD to the password' }),
      'Nicht gestartet: set PS_PASSWORD to the password',
      'Pas démarré: set PS_PASSWORD to the password',
      'Non avviato: set PS_PASSWORD to the password',
    ),
    saying(
      view('refused'),
      'Nicht gestartet: ohne Grund anzugeben',
      'Pas démarré: sans dire pourquoi',
      'Non avviato: senza dire perché',
    ),
    saying(
      view('restarting', { reason: 'mit Code 1 verschwunden' }),
      'Wird neu gestartet — mit Code 1 verschwunden',
      'Redémarrage — mit Code 1 verschwunden',
      'Riavvio — mit Code 1 verschwunden',
    ),
    saying(
      view('restarting'),
      'Wird neu gestartet — es ist verschwunden',
      'Redémarrage — il a disparu',
      'Riavvio — è scomparso',
    ),
    saying(view('failed', { reason: 'x' }), 'Fehlgeschlagen: x', 'Échec: x', 'Non riuscito: x'),
    saying(view('running'), 'Läuft', 'En cours', 'In esecuzione'),
    saying(
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, retryAt: 1_762_700_000 },
        }),
      }),
      'Wartet auf den Dienst',
      'En attente du service',
      'In attesa del servizio',
    ),
    saying(
      view('running', {
        status: aStatus({
          sync: {
            ...aStatus().sync,
            applied: false,
            appliedStages: 3,
            upToDate: false,
          },
        }),
      }),
      'Synchronisiert — 3 von 7 Schritten',
      'Synchronisation — 3 étapes sur 7',
      'Sincronizzazione — 3 passi su 7',
    ),
    // one stage: the French and the Italian word is singular
    saying(
      view('running', {
        status: aStatus({
          sync: {
            ...aStatus().sync,
            applied: false,
            appliedStages: 1,
            upToDate: false,
          },
        }),
      }),
      'Synchronisiert — 1 von 7 Schritten',
      'Synchronisation — 1 étape sur 7',
      'Sincronizzazione — 1 passo su 7',
    ),
    saying(
      view('running', { status: aStatus() }),
      'Aktuell',
      'À jour',
      'Aggiornato',
    ),
    saying(
      view('running', {
        status: aStatus({ sync: { ...aStatus().sync, upToDate: false } }),
      }),
      'Holt auf',
      'Rattrapage',
      'In aggiornamento',
    ),
    saying(
      refusedFor('actions'),
      'Aktualisierung nötig — Der Server hat die Daten von actions verweigert: Dieser Begleiter verlangt sie in einer Form, die der Server nicht gibt. Aktualisiere den Begleiter — die hier wartenden Bearbeitungen bleiben.',
      'Mise à jour nécessaire — Le serveur a refusé les données de actions: ce compagnon les demande sous une forme qu’il ne donne pas. Met à jour le compagnon — les modifications qui attendent ici restent.',
      'Aggiornamento necessario — Il server ha rifiutato i dati di actions: questo compagno li chiede in una forma che non dà. Aggiorna il compagno — le modifiche che aspettano qui restano.',
    ),
  ]

  it.each(['de', 'fr', 'it'] as const)('is said in %s as the tray’s line', (language) => {
    speak(language)
    for (const [seen, line] of lines) {
      expect(stateLine(seen), seen.phase).toBe(line[language])
    }
  })

  it('keeps the badge a word, and the why a line of its own', () => {
    speak('de')
    expect(stateWord(view('refused'))).toBe('Nicht gestartet')
    expect(stateWhy(view('refused'))).toBe('ohne Grund anzugeben')
    expect(stateWhy(view('restarting'))).toBe('es ist verschwunden')
    expect(stateWhy(view('failed', { reason: '6-mal verschwunden' }))).toBe(
      '6-mal verschwunden',
    )
    expect(stateWhy(view('stopped'))).toBeNull()
    expect(stateKind(view('refused'))).toBe('bad')
    speak('fr')
    expect(stateWord(view('stopped'))).toBe('Arrêté')
    expect(stateWord(view('restarting'))).toBe('Redémarrage')
    speak('it')
    expect(stateWord(view('signedOut'))).toBe('Disconnesso')
    expect(stateWhy(view('refused'))).toBe('senza dire perché')
  })
})

describe('the tray in the other languages', () => {
  afterEach(() => speak('en'))

  const running = view('running', { status: aStatus() })
  const paused = view('paused', { status: aStatus({ paused: true }) })
  const signedOut = view('signedOut', { reason: 'der Grund' })
  const names = (seen: SupervisorView) =>
    menuOf(seen).map(({ id, label }) => [id, label])

  it('names its entries and the state in German', () => {
    speak('de')
    expect(names(running)).toEqual([
      ['show', 'Fenster zeigen'],
      ['status', 'Aktuell'],
      ['toggle', 'Synchronisation anhalten'],
      ['restart', 'Agent neu starten'],
      ['signOut', 'Abmelden'],
      ['quit', 'Beenden'],
    ])
    expect(menuOf(paused)[2]?.label).toBe('Synchronisation fortsetzen')
    expect(names(signedOut)).toEqual([
      ['show', 'Fenster zeigen'],
      ['status', 'Abgemeldet: der Grund'],
      ['signIn', 'Anmelden…'],
      ['quit', 'Beenden'],
    ])
    expect(tooltipOf(running)).toBe(`${APP_NAME} — aktuell`)
  })

  it('names them in French', () => {
    speak('fr')
    expect(names(running)).toEqual([
      ['show', 'Afficher la fenêtre'],
      ['status', 'À jour'],
      ['toggle', 'Mettre la synchronisation en pause'],
      ['restart', 'Redémarrer l’agent'],
      ['signOut', 'Se déconnecter'],
      ['quit', 'Quitter'],
    ])
    expect(menuOf(paused)[2]?.label).toBe('Reprendre la synchronisation')
    expect(menuOf(signedOut)[2]?.label).toBe('Se connecter…')
    expect(tooltipOf(paused)).toBe(`${APP_NAME} — en pause`)
  })

  it('names them in Italian', () => {
    speak('it')
    expect(names(running)).toEqual([
      ['show', 'Mostra la finestra'],
      ['status', 'Aggiornato'],
      ['toggle', 'Metti in pausa la sincronizzazione'],
      ['restart', 'Riavvia l’agente'],
      ['signOut', 'Disconnetti'],
      ['quit', 'Esci'],
    ])
    expect(menuOf(paused)[2]?.label).toBe('Riprendi la sincronizzazione')
    expect(menuOf(signedOut)[2]?.label).toBe('Accedi…')
  })
})

describe('why nobody is signed in, in the other languages', () => {
  afterEach(() => speak('en'))

  it.each([
    [
      'de',
      [
        'Auf diesem Computer ist niemand angemeldet.',
        'Du hast dich hier abgemeldet.',
        'neunzig Tage',
        'Melde dich erneut an.',
      ],
    ],
    [
      'fr',
      [
        'Personne n’est connecté sur cet ordinateur.',
        'Tu as choisi de te déconnecter ici.',
        'quatre-vingt-dix jours',
        'Connecte-toi à nouveau.',
      ],
    ],
    [
      'it',
      [
        'Nessuno è connesso su questo computer.',
        'Ti sei disconnesso qui.',
        'novanta giorni',
        'Accedi di nuovo.',
      ],
    ],
  ] as const)('is said in %s', (language, [never, signedOut, ended, unreadable]) => {
    speak(language)
    expect(signedOutWhy('never')).toBe(never)
    expect(signedOutWhy('signed-out')).toBe(signedOut)
    for (const why of ['never', 'signed-out', 'ended', 'unreadable'] as const) {
      expect(signedOutWhy(why)).toMatch(/^[A-ZÀÈÉ].*\.$/)
    }
    expect(signedOutWhy('ended')).toContain(ended)
    expect(signedOutWhy('unreadable').endsWith(unreadable)).toBe(true)
  })

  it('is English again once English is spoken', () => {
    speak('it')
    expect(signedOutWhy('never')).not.toBe(
      'Nobody is signed in on this computer.',
    )
    speak('en')
    expect(signedOutWhy('never')).toBe(
      'Nobody is signed in on this computer.',
    )
  })
})
