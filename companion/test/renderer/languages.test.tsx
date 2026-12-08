import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type {
  AgentStatus,
  DataReport,
  EditView,
  LayerView,
} from '../../src/agent/protocol.ts'
import {
  About,
  Footer,
  StartUp,
  StateBadge,
  Why,
} from '../../src/renderer/App.tsx'
import {
  signedOutWhy,
  speak,
  stateLine,
  type Language,
} from '../../src/main/state.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { SupervisorView } from '../../src/main/supervisor.ts'
import {
  Connections,
  Edits,
  HowToConnect,
  LocalData,
  Sync,
} from '../../src/renderer/Sections.tsx'
import { TESTERS_GUIDES } from '../../src/renderer/guides.ts'
import { en, texts, textsOf, type Texts } from '../../src/renderer/texts.ts'
import { aStatus } from '../statusFixture.ts'

// The window in German, French and Italian — and what every language owes
// the English (texts.ts): each word whole, in the app's typography; the same
// guides; the cards saying what the English says, with QGIS's own labels.

const others = ['de', 'fr', 'it'] as const satisfies readonly Language[]

// the times the window says are the desktop's: here a known zone
const zone = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

// whatever language a test spoke: English, as every other test expects
afterEach(() => speak('en'))

/** what was rendered, as one text */
const words = (markup: string) =>
  markup
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .filter((word) => word !== '')
    .join('\n')

const seen = (
  phase: SupervisorView['phase'],
  changes: Partial<SupervisorView> = {},
) =>
  ({
    phase,
    reason: null,
    retryAt: null,
    restarts: 0,
    status: null,
    ...changes,
  }) satisfies SupervisorView

/** the cards of a status, with nothing listed yet — as the board orders them */
const cards = (status: AgentStatus) =>
  renderToStaticMarkup(
    <>
      <Sync status={status} />
      <Edits
        status={status}
        edits={null}
        asking={null}
        busy={false}
        onCopy={() => undefined}
        onAskDiscard={() => undefined}
        onKeep={() => undefined}
        onKeepFile={() => undefined}
        onBringEdits={() => undefined}
        onDiscard={() => undefined}
      />
      <Connections
        status={status}
        copying={false}
        onCopy={() => undefined}
      />
      <HowToConnect
        open
        onLeave={() => undefined}
        layers={null}
      />
    </>,
  )

describe('every word, in every language', () => {
  /** what each function is tried with */
  const SAMPLES: Record<string, unknown[]> = {
    againIn: [5],
    stages: [3, 7],
    errorsOf: [2, 'the service cannot be reached'],
    serviceRetrying: [2, 9],
    serviceRestarted: [2],
    scopeError: ['10:00:07', 'the service cannot be reached'],
    scopeAt: ['10:00:07'],
    scopeNothingLeft: ['10:00:07'],
    scopeLeft: ['10:00:07', '2 projects, 1 place'],
    projects: [2],
    subprojects: [2],
    places: [2],
    clientsWaiting: ['10:00:07'],
    clientsFailed: [2, 'canceling statement due to conflict'],
    pending: [2, true],
    sent: [2],
    rejected: [2],
    editOf: ['places'],
    editSince: ['10:00:07'],
    editSent: ['10:00:07'],
    moreEdits: [2],
    startWithComputerHow: [true],
    localDataHolds: ['1.2 MB', 2, 3],
    dataOf: ['someone-else@example.com'],
    // how many of its subprojects the GIS offers: null — the project is whole
    projectCounts: [2, 3, null],
    chosenInGis: [1, 2],
    chooseFound: [3],
    pasted: [2, ['A name', 'Another name']],
    chosenOf: [1, 3],
    choiceMade: [{ chosen: 1, of: 3, dropped: 2, created: 0 }],
    removeAsk: ['someone-else@example.com'],
    removeLoses: [2],
    removeKeepHow: [true],
    removeDiscarding: [2],
    keptEdits: [2, '/home/me/ps-companion-edits-2026-12-08.json'],
    broughtBack: [{ kept: 2, broken: 1 }],
    inUse: [7, 50, 2],
    key: ['place_id'],
    signedInAs: [{ email: 'me@example.com', name: 'Me' }],
    about: [
      {
        version: '0.1.0',
        electron: '45.6.1',
        node: '24.23.0',
        platform: 'linux x64',
      },
    ],
    agent: [4242, '10:00:00'],
    dataDir: ['/home/me/.ps-companion'],
    updateReady: ['0.1.1'],
  }

  /** every number in the sample as this one — for the singular */
  const numbersAs = (as: number, sample: unknown[]): unknown[] =>
    sample.map((arg) => (typeof arg === 'number' ? as : arg))

  /** every word a language says: those that stand, and what each function says — for its sample, and with every number as 1 */
  const saidIn = (of: Texts): [where: string, word: string][] => {
    const said: [string, string][] = []
    const walk = (value: unknown, at: string) => {
      if (typeof value === 'string') said.push([at, value])
      else if (Array.isArray(value)) {
        value.forEach((part, index) => walk(part, `${at}[${index}]`))
      } else if (value !== null && typeof value === 'object') {
        for (const [name, part] of Object.entries(value)) {
          walk(part, `${at}.${name}`)
        }
      }
    }
    const unsampled: string[] = []
    for (const [name, value] of Object.entries(of)) {
      if (typeof value !== 'function') {
        walk(value, name)
        continue
      }
      const say = value as (...args: unknown[]) => unknown
      const sample = SAMPLES[name]
      if (sample === undefined) {
        unsampled.push(name)
        continue
      }
      walk(say(...sample), name)
      walk(say(...numbersAs(1, sample)), `${name}, all one`)
    }
    expect(unsampled, 'functions without a sample').toEqual([])
    // the four tables an edit can be of, and the removal of anybody's data
    for (const table of ['projects', 'places', 'actions', 'checks'] as const) {
      walk(of.editOf(table), `editOf(${table})`)
    }
    walk(of.removeAsk(null), 'removeAsk(null)')
    return said
  }

  const typography: [rule: string, broken: (word: string) => boolean][] = [
    [
      'no straight apostrophe — the typographic one',
      (word) => word.includes("'"),
    ],
    ['no straight double quote', (word) => word.includes('"')],
    ['no double space', (word) => / {2}/.test(word)],
    // the app's rule for its catalogs (scripts/check-i18n-punctuation.mjs)
    ['no space before ? ! : ;', (word) => / [?!:;]/.test(word)],
    ['no space at either end', (word) => word !== word.trim()],
    ['no line break', (word) => /\n/.test(word)],
    ['the ellipsis, not three dots', (word) => word.includes('...')],
    // inside the guillemets a no-break space: the mark stays with its word
    ['no breakable space inside « »', (word) => /« | »/.test(word)],
  ]

  it.each(['en', ...others] as const)('is whole in %s', (language) => {
    const said = saidIn(textsOf(language))
    // everything was looked at
    expect(said.length).toBeGreaterThan(110)
    for (const [where, word] of said) {
      expect(word, where).not.toBe('')
      for (const [rule, broken] of typography) {
        expect(broken(word), `${where}: ${rule}`).toBe(false)
      }
    }
    // Swiss German, as the app writes it: no sharp s
    if (language === 'de') {
      for (const [, word] of said) expect(word.includes('ß')).toBe(false)
    }
  })

  it('has, in every language, what the English has', () => {
    for (const language of others) {
      const of = textsOf(language)
      expect(Object.keys(of).sort(), language).toEqual(Object.keys(en).sort())
      // a product name, and the guides — the same everywhere (guides.ts)
      expect(of.title, language).toBe('PS GIS companion')
      expect(of.testersGuide, language).toEqual(en.testersGuide)
      expect(of.testersGuide, language).toEqual(TESTERS_GUIDES)
      expect(of.qgisSteps, language).toHaveLength(en.qgisSteps.length)
      expect(of.qgisWindowAt, language).toBe(en.qgisWindowAt)
      expect(Object.keys(of.noStatus).sort(), language).toEqual(
        Object.keys(en.noStatus).sort(),
      )
      // the field of each row of the connection window is named once
      expect(
        new Set(of.qgisWindow.map(([field]) => field)).size,
        language,
      ).toBe(of.qgisWindow.length)
      expect(of.qgisWindow, language).toHaveLength(en.qgisWindow.length)
      // a paragraph per part, and the one word that matters marked bold
      expect(of.whatItIs, language).toHaveLength(en.whatItIs.length)
      expect(
        of.whatItIs.map((part) => part.split('**').length),
        language,
      ).toEqual(en.whatItIs.map((part) => part.split('**').length))
    }
  })

  it('names one and several rightly', () => {
    expect(textsOf('de').projects(1)).toBe('1 Projekt')
    expect(textsOf('de').projects(2)).toBe('2 Projekte')
    expect(textsOf('de').places(2)).toBe('2 Orte')
    expect(textsOf('de').subprojects(1)).toBe('1 Teilprojekt')
    expect(textsOf('fr').projects(2)).toBe('2 projets')
    expect(textsOf('fr').places(1)).toBe('1 lieu')
    expect(textsOf('fr').places(2)).toBe('2 lieux')
    expect(textsOf('fr').subprojects(2)).toBe('2 sous-projets')
    expect(textsOf('fr').stages(1, 7)).toBe('1 étape sur 7 appliquée')
    expect(textsOf('fr').stages(3, 7)).toBe('3 étapes sur 7 appliquées')
    expect(textsOf('it').projects(1)).toBe('1 progetto')
    expect(textsOf('it').places(2)).toBe('2 luoghi')
    expect(textsOf('it').stages(1, 7)).toBe('1 passo su 7 applicato')
    expect(textsOf('it').stages(3, 7)).toBe('3 passi su 7 applicati')
    expect(textsOf('fr').pending(1, true)).toBe(
      '1 en attente d’envoi — retenue tant que la pause dure',
    )
    expect(textsOf('fr').pending(2, true)).toBe(
      '2 en attente d’envoi — retenues tant que la pause dure',
    )
    expect(textsOf('it').pending(1, true)).toBe(
      '1 in attesa di invio — trattenuta durante la pausa',
    )
    expect(textsOf('it').sent(1)).toBe(
      '1 inviata, in attesa della riga del server',
    )
    expect(textsOf('it').rejected(2)).toBe('2 rifiutate dal server')
    // the ones that change more than their last letter
    expect(textsOf('fr').sent(1)).toBe(
      '1 envoyée, en attente de la ligne du serveur',
    )
    expect(textsOf('fr').removeLoses(1)).toBe(
      '1 modification que le serveur n’a pas acceptée sera perdue par ce retrait.',
    )
    expect(textsOf('fr').removeLoses(2)).toBe(
      '2 modifications que le serveur n’a pas acceptées seront perdues par ce retrait.',
    )
    expect(textsOf('it').removeLoses(2)).toBe(
      '2 modifiche che il server non ha accettato vanno perse con la rimozione.',
    )
    expect(textsOf('de').removeLoses(1)).toBe(
      '1 Änderung, die der Server nicht angenommen hat, geht damit verloren.',
    )
    expect(textsOf('de').sent(2)).toBe(
      '2 gesendet, warten auf die Zeilen des Servers',
    )
    expect(textsOf('de').clientsFailed(1, null)).toBe(
      '1 Transaktion des Agenten ist an einem GIS-Programm gescheitert — die letzte: ohne zu sagen was',
    )
  })

  // the waiting edits, kept in a file and brought back (proposal, §10)
  it('says of the file, in every language, what was kept and what came back', () => {
    const file = '/home/me/ps-companion-edits-2026-12-08.json'
    for (const language of ['en', ...others] as const) {
      const of = textsOf(language)
      // one kept, and where; one brought back or none; one left out
      for (const word of [
        of.keptEdits(1, file),
        of.keptEdits(2, file),
        of.broughtBack({ kept: 1, broken: 0 }),
        of.broughtBack({ kept: 2, broken: 0 }),
        of.broughtBack({ kept: 2, broken: 1 }),
        of.broughtBack({ kept: 0, broken: 1 }),
        of.removeKeepHow(true),
        of.removeKeepHow(false),
        of.keptNothing,
        of.keepEdits,
        of.bringEdits,
        of.removeKeepFirst,
      ]) {
        expect(word).not.toBe('')
        // the path is said as it is
        if (word.includes('ps-companion-edits')) expect(word).toContain(file)
      }
      // kept: said only of a file that was written
      expect(of.keptEdits(1, file)).toContain('1 ')
      expect(of.keptEdits(2, file)).toContain('2 ')
      expect(of.keptEdits(1, file)).not.toBe(of.keptEdits(2, file))
      expect(of.broughtBack({ kept: 1, broken: 0 })).toContain('1 ')
      expect(of.broughtBack({ kept: 2, broken: 0 })).toContain('2 ')
      expect(of.broughtBack({ kept: 1, broken: 0 })).not.toBe(
        of.broughtBack({ kept: 2, broken: 0 }),
      )
      expect(of.broughtBack({ kept: 0, broken: 1 })).toContain('1 ')
      expect(of.broughtBack({ kept: 2, broken: 0 })).not.toContain('1 ')
      // the way to the file is another where nobody can be signed in
      expect(of.removeKeepHow(true)).not.toBe(of.removeKeepHow(false))
    }
    expect(en.keptEdits(2, '/home/me/k.json')).toBe(
      '2 edits kept in /home/me/k.json. They still wait here to be sent.',
    )
    expect(en.broughtBack({ kept: 2, broken: 1 })).toBe(
      '2 edits were brought back — they wait to be sent. 1 edit could not be read and was left out.',
    )
    expect(en.broughtBack({ kept: 0, broken: 0 })).toBe(
      'No edit was brought back.',
    )
    expect(textsOf('de').broughtBack({ kept: 1, broken: 1 })).toBe(
      '1 Änderung wurde zurückgeholt — sie wartet aufs Senden. 1 Änderung liess sich nicht lesen und wurde übergangen.',
    )
    expect(textsOf('fr').broughtBack({ kept: 1, broken: 2 })).toBe(
      '1 modification a été ramenée — elle attend d’être envoyée. 2 modifications n’ont pas pu être lues et ont été laissées de côté.',
    )
    expect(textsOf('it').broughtBack({ kept: 2, broken: 1 })).toBe(
      '2 modifiche sono state riportate — aspettano di essere inviate. 1 modifica non si è potuta leggere ed è stata lasciata da parte.',
    )
  })

  it('composes in the language of its words, whatever is spoken', () => {
    // the words of a language, asked for while English is spoken
    expect(texts).toBe(en)
    expect(textsOf('de').localDataHolds('1 MB', 1, 2)).toBe(
      '1 MB auf diesem Computer — 1 Projekt, 2 Orte',
    )
    expect(textsOf('de').projectCounts(1, 1, null)).toBe(
      '1 Teilprojekt, 1 Ort, alle im GIS',
    )
    expect(textsOf('fr').localDataHolds('1 MB', 2, 1)).toBe(
      '1 MB sur cet ordinateur — 2 projets, 1 lieu',
    )
    expect(textsOf('it').projectCounts(2, 2, null)).toBe(
      '2 sottoprogetti, 2 luoghi, tutti nel GIS',
    )
  })

  // the working set (agent/workingSet.ts): what the card says of it, what
  // pasted names came to, and what a choice came to
  it('says of the working set, in every language, how many are offered and what a choice came to', () => {
    for (const language of ['en', ...others] as const) {
      const of = textsOf(language)
      // nothing said of it where a project has no subproject
      expect(of.projectCounts(0, 0, null), language).toBe(
        of.projectCounts(0, 0, 1),
      )
      expect(of.projectCounts(2, 3, null), language).toContain('2 ')
      expect(of.projectCounts(2, 3, 1), language).toContain('1 ')
      expect(of.projectCounts(2, 3, null), language).not.toBe(
        of.projectCounts(2, 3, 1),
      )
      // what was pasted: how many chosen, and the missed ones named where there were — by nothing where none was
      expect(of.pasted(2, []), language).not.toContain(':')
      expect(of.pasted(2, ['Fichte']), language).toContain(': Fichte.')
      expect(of.pasted(1, []), language).not.toBe(of.pasted(2, []))
      expect(of.chosenOf(1, 3), language).not.toBe(of.chosenOf(2, 3))
      // what a choice came to: made whole again, reduced, and nothing that moved
      const whole = of.choiceMade({
        chosen: null,
        of: 586,
        dropped: 0,
        created: 1100,
      })
      expect(whole, language).toContain('1100')
      expect(
        of.choiceMade({ chosen: null, of: 586, dropped: 0, created: 0 }),
        language,
      ).not.toBe(whole)
      expect(
        of.choiceMade({ chosen: 20, of: 586, dropped: 1, created: 2 }),
        language,
      ).toContain('1 ')
      expect(
        of.choiceMade({ chosen: 20, of: 586, dropped: 0, created: 0 }),
        language,
      ).not.toContain(' — ')
      expect(
        of.choiceMade({ chosen: 20, of: 586, dropped: 0, created: 0 }),
        language,
      ).toContain('20')
    }
    expect(en.projectCounts(2, 3, null)).toBe(
      '2 subprojects, 3 places, all in the GIS',
    )
    expect(en.projectCounts(2, 3, 1)).toBe(
      '2 subprojects, 3 places, 1 of 2 in the GIS',
    )
    expect(en.pasted(2, ['Fichte alba', 'Carex x'])).toBe(
      '2 subprojects chosen. Not found: Fichte alba, Carex x.',
    )
    expect(
      en.choiceMade({ chosen: 20, of: 586, dropped: 1100, created: 0 }),
    ).toBe('20 of 586 subprojects in the GIS — 1100 layers left.')
    expect(en.choiceMade({ chosen: 20, of: 586, dropped: 1, created: 2 })).toBe(
      '20 of 586 subprojects in the GIS — 1 layer left, 2 layers made.',
    )
    expect(en.choiceMade({ chosen: 20, of: 586, dropped: 0, created: 0 })).toBe(
      '20 of 586 subprojects in the GIS.',
    )
    expect(
      en.choiceMade({ chosen: null, of: 586, dropped: 0, created: 1100 }),
    ).toBe(
      'Every subproject of the project is in the GIS again — 1100 layers made.',
    )
    expect(
      en.choiceMade({ chosen: null, of: 586, dropped: 0, created: 0 }),
    ).toBe('Every subproject of the project is in the GIS again.')
    expect(
      textsOf('de').choiceMade({ chosen: 20, of: 586, dropped: 1, created: 2 }),
    ).toBe('20 von 586 Teilprojekten im GIS — 1 Layer weg, 2 Layer gemacht.')
    expect(
      textsOf('de').choiceMade({
        chosen: null,
        of: 586,
        dropped: 0,
        created: 1100,
      }),
    ).toBe(
      'Jedes Teilprojekt des Projekts ist wieder im GIS — 1100 Layer gemacht.',
    )
    expect(
      textsOf('fr').choiceMade({ chosen: 20, of: 586, dropped: 1, created: 2 }),
    ).toBe(
      '20 sur 586 sous-projets dans le SIG — 1 couche partie, 2 couches faites.',
    )
    expect(
      textsOf('fr').choiceMade({
        chosen: null,
        of: 586,
        dropped: 0,
        created: 1100,
      }),
    ).toBe(
      'Chaque sous-projet du projet est de nouveau dans le SIG — 1100 couches faites.',
    )
    expect(
      textsOf('it').choiceMade({ chosen: 20, of: 586, dropped: 1, created: 2 }),
    ).toBe('20 di 586 sottoprogetti nel GIS — 1 layer tolto, 2 layer fatti.')
    expect(
      textsOf('it').choiceMade({
        chosen: null,
        of: 586,
        dropped: 0,
        created: 1100,
      }),
    ).toBe(
      'Ogni sottoprogetto del progetto è di nuovo nel GIS — 1100 layer fatti.',
    )
  })

  it('follows the language spoken — and is English again when English is', () => {
    expect(texts).toBe(en)
    speak('de')
    expect(texts).toBe(textsOf('de'))
    expect(texts.signIn).toBe('Anmelden')
    speak('fr')
    expect(texts.signIn).toBe('Se connecter')
    speak('it')
    expect(texts.signIn).toBe('Accedi')
    speak('en')
    expect(texts).toBe(en)
    expect(texts.signIn).toBe('Sign in')
  })
})

/**
 * QGIS 3.40's own labels, read off its translations (qgis_de.qm, qgis_fr.qm,
 * qgis_it.qm): what a user looks for in a QGIS that speaks their language —
 * even where QGIS left a label as it is ("Session ROLE", "sessione ROLE").
 */
const QGIS = {
  de: {
    menu: 'Layer ▸ Layer hinzufügen ▸ PostGIS-Layer hinzufügen…',
    then: ', dann Neu.',
    window: [
      'Name',
      'Dienst',
      'Host, Port, Datenbank',
      'SSL-Modus',
      'Sitzungsrolle',
      'Authentifizierung',
    ],
    inTheWindow: ['Verbindung testen', 'Benutzername', 'Kennwort', 'Speichern'],
    browser: 'Bedienfeld Browser',
  },
  fr: {
    menu: 'Couche ▸ Ajouter une couche ▸ Ajouter des couches PostGIS…',
    then: ', puis Nouveau.',
    window: [
      'Nom',
      'Service',
      'Hôte, Port, Base de données',
      'SSL mode',
      'Session ROLE',
      'Authentification',
    ],
    inTheWindow: [
      'Tester la connexion',
      'Nom d’utilisateur',
      'Mot de passe',
      'Stocker',
    ],
    browser: 'panneau Explorateur',
  },
  it: {
    menu: 'Layer ▸ Aggiungi Layer ▸ Aggiungi Layer PostGIS…',
    then: ', poi Nuovo.',
    window: [
      'Nome',
      'Servizio',
      'Host, Porta, Database',
      'Modalità SSL',
      'sessione ROLE',
      'Autenticazione',
    ],
    inTheWindow: ['Prova Connessione', 'Nome Utente', 'Password', 'Memorizza'],
    browser: 'pannello Browser',
  },
} as const

/** the signed-out window: the badge, and why nobody is signed in */
const SIGNED_OUT = {
  de: ['Abgemeldet', 'Auf diesem Computer ist niemand angemeldet.'],
  fr: ['Déconnecté', 'Personne n’est connecté sur cet ordinateur.'],
  it: ['Disconnesso', 'Nessuno è connesso su questo computer.'],
} as const

/** the way on, and the way out */
const SIGN_IN = { de: 'Anmelden', fr: 'Se connecter', it: 'Accedi' } as const
const SIGN_OUT = {
  de: 'Abmelden',
  fr: 'Se déconnecter',
  it: 'Disconnetti',
} as const

/** the word that stands bold in what the companion is */
const GEOMETRIES = {
  de: 'Geometrien',
  fr: 'géométries',
  it: 'geometrie',
} as const

/** a newer companion, and the link's word */
const NEWER_VERSION = {
  de: 'Eine neue Version ist bereit: 0.1.1',
  fr: 'Une mise à jour est prête: 0.1.1',
  it: 'Un aggiornamento è pronto: 0.1.1',
} as const
const DOWNLOAD = {
  de: 'Herunterladen',
  fr: 'Télécharger',
  it: 'Scarica',
} as const

describe('the window in German, French and Italian', () => {
  it.each(others)(
    'says the cards in %s as it says them in English',
    (language) => {
      speak(language)
      const of = textsOf(language)
      expect(texts).toBe(of)

      // a sync up to date
      const shown = words(cards(aStatus()))
      expect(shown).toContain(of.sync)
      expect(shown).toContain(of.stages(7, 7))
      expect(shown).toContain(`${of.errors}\n${of.none}`)
      expect(shown).toContain(of.scopeNothingLeft('10:00:07'))
      expect(shown).toContain(of.clientsQuiet)
      expect(shown).toContain(of.inUse(1, 50, 0))
      expect(shown).toContain(of.copy)
      expect(shown).not.toContain('postgresql://')
      for (const step of of.qgisSteps) expect(shown).toContain(step)

      // the connection window, field by field — QGIS's own labels
      const markup = cards(aStatus())
      const table = markup.slice(
        markup.indexOf('<table class="window">'),
        markup.indexOf('</table>'),
      )
      expect(words(table)).toBe(of.qgisWindow.flat().join('\n'))
      expect(of.qgisWindow.map(([field]) => field)).toEqual([
        ...QGIS[language].window,
        expect.any(String),
      ])
      expect(of.qgisSteps[0]).toBe(
        `${QGIS[language].menu}${QGIS[language].then}`,
      )
      // in the window's rows, and in the steps that name its buttons
      const joined = [...of.qgisWindow.flat(), ...of.qgisSteps].join('\n')
      for (const label of QGIS[language].inTheWindow) {
        expect(joined, label).toContain(label)
      }
      expect(of.qgisSteps.at(-1)).toContain(QGIS[language].browser)

      // a sync behind, with what went wrong
      const retryAt = Date.now() + 12_500
      const behind = words(
        cards(
          aStatus({
            sync: {
              stages: 7,
              appliedStages: 3,
              applied: false,
              upToDate: false,
              errors: 4,
              lastError: 'the service cannot be reached',
              restarts: 2,
              retryAt,
              refused: null,
            },
            scope: {
              at: '2026-12-05T10:00:07.000Z',
              pruned: { projects: 2, subprojects: 0, places: 1 },
            },
            gate: {
              waitingSince: null,
              failures: 3,
              lastFailure: 'canceling statement due to conflict',
            },
            edits: { pending: 2, sent: 1, rejected: 0 },
          }),
        ),
      )
      expect(behind).toContain(of.stages(3, 7))
      expect(behind).toContain(of.errorsOf(4, 'the service cannot be reached'))
      // what left is counted in the language's words, as the card counts it
      expect(behind).toContain(
        of.scopeLeft('10:00:07', [of.projects(2), of.places(1)].join(', ')),
      )
      expect(behind).toContain(of.pending(2, false))
      expect(behind).toContain(of.sent(1))
    },
  )

  it.each(others)(
    'says a newer companion in %s — one line, with the way to it; and names the companion as it is named in every language',
    (language) => {
      speak(language)
      const app = {
        version: '0.1.0',
        electron: '45.6.1',
        node: '24.23.0',
        platform: 'linux x64',
        dataDir: '/home/me/.local/share/ps-companion/data',
        language,
        update: {
          version: '0.1.1',
          address:
            'https://github.com/barbalex/ps/releases/tag/companion-v0.1.1',
        },
        releases: 'https://github.com/barbalex/ps/releases',
        installed: true,
        startWithComputer: true,
        tray: true,
      } satisfies CompanionView['app']
      const markup = renderToStaticMarkup(
        <Footer
          app={app}
          status={null}
        />,
      )
      const shown = words(markup)
      // the line, and the word of the link — only in that link
      expect(shown).toContain(NEWER_VERSION[language])
      expect(shown.split('\n')).toContain(DOWNLOAD[language])
      expect(markup).toContain(
        `<a href="${app.update.address}" target="_blank" rel="noopener noreferrer">${DOWNLOAD[language]}</a>`,
      )
      // the name is the product's, in every language
      expect(shown).toContain(`PS GIS companion 0.1.0 · Electron 45.6.1`)
      // and nothing of another language's words
      for (const other of others.filter((spoken) => spoken !== language)) {
        expect(shown).not.toContain(NEWER_VERSION[other])
        expect(shown).not.toContain(DOWNLOAD[other])
      }
    },
  )

  it.each(others)('lists the layers under their key in %s', (language) => {
    speak(language)
    const of = textsOf(language)
    const layers: LayerView[] = [
      {
        name: 'apflora_migrated_abies_alba_mill_populations_points',
        key: 'place_id',
      },
      { name: 'projects', key: 'project_id' },
    ]
    const shown = words(
      renderToStaticMarkup(
        <HowToConnect
          open
          onLeave={() => undefined}
          layers={layers}
        />,
      ),
    )
    expect(shown).toContain(of.layersHere)
    expect(shown).toContain(
      `apflora_migrated_abies_alba_mill_populations_points\n (${of.key('place_id')})`,
    )
    expect(shown).toContain(of.layersHow)
  })

  it.each(others)(
    'is signed out in %s — the badge, why, and the way on',
    (language) => {
      speak(language)
      const of = textsOf(language)
      const [badge, why] = SIGNED_OUT[language]
      const signedOut = seen('signedOut', { reason: signedOutWhy('never') })
      expect(signedOut.reason).toBe(why)
      expect(stateLine(signedOut)).toBe(`${badge}: ${why}`)
      expect(
        renderToStaticMarkup(
          <>
            <StateBadge supervisor={signedOut} />
            <Why supervisor={signedOut} />
          </>,
        ),
      ).toBe(
        `<span class="state state--gone">${badge}</span><p class="why why--quiet">${why}</p>`,
      )
      // the way on, and what to expect of it
      expect(of.signIn).toBe(SIGN_IN[language])
      expect(of.signOut).toBe(SIGN_OUT[language])
      expect(of.signInHow).not.toBe(en.signInHow)
    },
  )

  it.each(others)(
    'says in %s what the companion is — a paragraph per part, one word bold',
    (language) => {
      speak(language)
      const of = textsOf(language)
      const about = renderToStaticMarkup(<About />)
      expect(about.match(/<p>/g)).toHaveLength(3)
      expect(about).toContain(`<strong>${GEOMETRIES[language]}</strong>`)
      expect(about).not.toContain('**')
      expect(words(about.replace(/<\/?strong>/g, ''))).toBe(
        of.whatItIs.map((part) => part.replaceAll('**', '')).join('\n'),
      )
      // said of the app itself, the companion, the GIS and the geometries — in its words
      for (const word of {
        de: ['promote-species.app', 'Begleiter', 'GIS-Programm', 'Geometrien'],
        fr: ['promote-species.app', 'compagnon', 'SIG', 'géométries'],
        it: ['promote-species.app', 'compagno', 'GIS', 'geometrie'],
      }[language]) {
        expect(about, word).toContain(word)
      }
    },
  )

  it.each(others)('shows the edits and the local data in %s', (language) => {
    speak(language)
    const of = textsOf(language)
    const edits: EditView[] = [
      {
        id: 'a50b4c1e-0000-7000-8000-000000000001',
        table: 'places',
        rowId: '30000000-0000-7000-8000-000000000001',
        label: 'A point',
        state: 'rejected',
        message: 'refused: not yours',
        createdAt: '2026-12-05T10:00:00.000Z',
        sentAt: '2026-12-05T10:00:07.000Z',
        geojson: '{"type":"Point","coordinates":[8.5,47.5]}',
      },
    ]
    const shown = words(
      renderToStaticMarkup(
        <>
          <Edits
            status={aStatus({ edits: { pending: 1, sent: 0, rejected: 1 } })}
            edits={edits}
            asking={null}
            busy={false}
            onCopy={() => undefined}
            onAskDiscard={() => undefined}
            onKeep={() => undefined}
            onKeepFile={() => undefined}
            onBringEdits={() => undefined}
            onDiscard={() => undefined}
          />
          <LocalData
            overview={REPORT}
            mine={false}
            signedIn
            canKeep
            canChoose
            picking={null}
            subprojects={null}
            asking={false}
            busy={false}
            onAsk={() => undefined}
            onKeep={() => undefined}
            onKeepFile={() => undefined}
            onPick={() => undefined}
            onChoose={() => undefined}
            onClosePicker={() => undefined}
            onRemove={() => undefined}
          />
          <StartUp
            on={false}
            tray
            busy={false}
            onChoose={() => undefined}
          />
        </>,
      ),
    )
    // the removal's ask, where edits would be lost: the file is offered first
    const asked = words(
      renderToStaticMarkup(
        <LocalData
          overview={REPORT}
          mine={false}
          signedIn
          canKeep
          canChoose={false}
          picking={null}
          subprojects={null}
          asking
          busy={false}
          onAsk={() => undefined}
          onKeep={() => undefined}
          onKeepFile={() => undefined}
          onPick={() => undefined}
          onChoose={() => undefined}
          onClosePicker={() => undefined}
          onRemove={() => undefined}
        />,
      ),
    )
    expect(asked).toContain(of.removeLoses(2))
    expect(asked).toContain(of.removeKeepFirst)
    expect(asked).not.toContain(of.removeKeepHow(true))
    // the working set: the way to choose a project’s subprojects for the GIS,
    // and its picker — said in that language
    // …where a project has two subprojects at least to choose among
    const twoSubprojects: DataReport = {
      ...REPORT,
      projects: [{ ...REPORT.projects[0]!, subprojects: 2 }],
    }
    expect(shown).not.toContain(of.chooseSubprojects)
    expect(
      words(
        renderToStaticMarkup(
          <LocalData
            overview={twoSubprojects}
            mine={false}
            signedIn
            canKeep
            canChoose
            picking={null}
            subprojects={null}
            asking={false}
            busy={false}
            onAsk={() => undefined}
            onKeep={() => undefined}
            onKeepFile={() => undefined}
            onPick={() => undefined}
            onChoose={() => undefined}
            onClosePicker={() => undefined}
            onRemove={() => undefined}
          />,
        ),
      ),
    ).toContain(of.chooseSubprojects)
    expect(of.chooseSubprojects).not.toBe(en.chooseSubprojects)
    const picked = words(
      renderToStaticMarkup(
        <LocalData
          overview={REPORT}
          mine={false}
          signedIn
          canKeep
          canChoose
          picking={REPORT.projects[0]!.id}
          subprojects={[
            {
              id: 'a50b4c1e-0000-7000-8000-000000000001',
              name: 'Abies alba Mill.',
              places: 3,
              inGis: true,
            },
            {
              id: 'a50b4c1e-0000-7000-8000-000000000002',
              name: 'Carex digitata',
              places: 0,
              inGis: false,
            },
          ]}
          asking={false}
          busy={false}
          onAsk={() => undefined}
          onKeep={() => undefined}
          onKeepFile={() => undefined}
          onPick={() => undefined}
          onChoose={() => undefined}
          onClosePicker={() => undefined}
          onRemove={() => undefined}
        />,
      ),
    )
    for (const word of [
      of.inTheGis,
      of.chooseAll,
      of.chooseNone,
      of.chooseThem,
      of.choiceWhat,
      of.apply,
      of.cancel,
      of.chosenOf(1, 2),
    ]) {
      expect(picked).toContain(word)
      expect(word).not.toBe('')
    }
    expect(of.choiceWhat).not.toBe(en.choiceWhat)
    // the switch for starting with the computer, and what it means
    expect(shown).toContain(of.startWithComputer)
    expect(shown).toContain(of.startWithComputerHow(true))
    expect(of.startWithComputer).not.toBe(en.startWithComputer)
    expect(of.startWithComputerHow(true)).not.toBe(
      en.startWithComputerHow(true),
    )
    expect(shown).toContain(of.edits)
    expect(shown).toContain(`${of.editOf('places')} A point`)
    expect(shown).toContain(of.editRefused)
    expect(shown).toContain(of.copyGeometry)
    expect(shown).toContain(of.discard)
    // the waiting edits, kept in a file and brought back: said in that language
    expect(shown).toContain(of.keepEdits)
    expect(shown).toContain(of.bringEdits)
    expect(of.keepEdits).not.toBe(en.keepEdits)
    expect(of.bringEdits).not.toBe(en.bringEdits)
    expect(shown).toContain(of.localData)
    expect(shown).toContain(of.localDataHolds('318 B', 1, 3))
    expect(shown).toContain(of.dataOf('someone-else@example.com'))
    expect(shown).toContain(`(${of.projectCounts(1, 3, null)})`)
    expect(shown).toContain(of.removeData)
  })
})

/** what the local data holds — someone else's, the signed-in user is told */
const REPORT: DataReport = {
  present: true,
  bytes: 318,
  projects: [
    { id: 'p1', name: 'A project', subprojects: 1, places: 3, chosen: null },
  ],
  edits: [],
  layers: [],
  owner: {
    userId: '00000000-0000-7000-8000-000000000099',
    email: 'someone-else@example.com',
    name: 'Someone Else',
  },
  unsent: 2,
}
