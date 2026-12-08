import type { EditTable } from '../agent/protocol.ts'
import { GIS_SCHEMA, layersDone, saidLayers } from './format.ts'
import { TESTERS_GUIDES } from './guides.ts'
import type { Texts } from './texts.ts'

/**
 * Every word the window says — French: the English (texts.ts) in full, typed
 * against it, so that a word missing or mistyped does not compile. Written
 * in the app's words where it has them (src/i18n/fr.json), and it says tu.
 * The steps for QGIS name QGIS's own labels, read off its French translation
 * (3.40) — where it left one untranslated, as it shows it.
 */
export const fr: Texts = {
  title: 'PS GIS companion',
  loading: 'Lecture de l’état du compagnon…',
  noBridge:
    'Cette fenêtre appartient au compagnon de bureau et ne sert à rien seule: elle est ouverte par `npm run desktop` (README).',
  againIn: (seconds: number) => `un nouveau démarrage dans ${seconds} s`,

  noStatus: {
    starting:
      'L’agent démarre: il se connecte, ouvre la base de données locale et se synchronise.',
    stopping: 'L’agent s’arrête: la base de données locale se ferme avec lui.',
    stopped:
      'L’agent est arrêté. La base de données locale est fermée, et aucun SIG ne peut se connecter tant qu’il n’est pas redémarré.',
    refused: 'L’agent n’a pas démarré, et ne redémarre pas de lui-même.',
    restarting:
      'L’agent a disparu. Il redémarre de lui-même, chaque fois après une pause plus longue.',
    failed:
      'L’agent a disparu une fois de trop et ne redémarre pas de lui-même. Relance-le d’ici ou depuis l’icône du compagnon.',
  },

  sync: 'Synchronisation',
  progress: 'Progression',
  stages: (applied: number, of: number) =>
    `${applied} étape${applied === 1 ? '' : 's'} sur ${of} appliqué${applied === 1 ? 'e' : 'es'}`,
  errors: 'Erreurs',
  none: 'aucune',
  errorsOf: (count: number, last: string | null) =>
    `${count} — la dernière: ${last ?? 'sans dire quoi'}`,
  service: 'Service',
  serviceRetrying: (restarts: number, inSeconds: number) =>
    `non atteint; la synchronisation a été relancée ${restarts} fois jusqu’ici, la prochaine dans ${inSeconds} s`,
  serviceRestarted: (restarts: number) =>
    `n’a pas été atteint; la synchronisation a été relancée ${restarts} fois`,
  scope: 'Périmètre',
  scopeNotYet: 'pas encore comparé au serveur',
  scopeError: (at: string, error: string) =>
    `comparé à ${at}, sans succès: ${error}`,
  scopeAt: (at: string) => `comparé à ${at}`,
  scopeNothingLeft: (at: string) =>
    `comparé à ${at}: rien n’a quitté ta portée`,
  scopeLeft: (at: string, what: string) =>
    `comparé à ${at}: a quitté ta portée et été retiré localement — ${what}`,
  projects: (count: number) => `${count} projet${count === 1 ? '' : 's'}`,
  subprojects: (count: number) =>
    `${count} sous-projet${count === 1 ? '' : 's'}`,
  places: (count: number) => `${count} lieu${count === 1 ? '' : 'x'}`,
  clients: 'Clients SIG',
  clientsWaiting: (since: string) =>
    `la synchronisation attend depuis ${since} la fin d’une lecture d’un client SIG`,
  clientsFailed: (failures: number, last: string | null) =>
    `${failures} transaction${failures === 1 ? '' : 's'} de l’agent ${failures === 1 ? 'a' : 'ont'} échoué à cause d’un client SIG — la dernière: ${last ?? 'sans dire quoi'}`,
  clientsQuiet: 'aucun ne retient la synchronisation',

  edits: 'Modifications',
  pending: (count: number, paused: boolean) =>
    `${count} en attente d’envoi${paused ? ` — retenue${count === 1 ? '' : 's'} tant que la pause dure` : ''}`,
  sent: (count: number) =>
    `${count} envoyée${count === 1 ? '' : 's'}, en attente de ${count === 1 ? 'la ligne' : 'des lignes'} du serveur`,
  rejected: (count: number) =>
    `${count} refusée${count === 1 ? '' : 's'} par le serveur`,
  editOf: (table: EditTable) =>
    ({
      projects: 'le périmètre du projet',
      places: 'le lieu',
      actions: 'l’action',
      checks: 'le contrôle',
    })[table],
  editSince: (at: string) => `en attente, depuis ${at}`,
  editSent: (at: string) =>
    `envoyée à ${at}, en attente de la ligne de l’application`,
  editRefused: 'refusée par le serveur',
  moreEdits: (count: number) =>
    `${count} autre${count === 1 ? '' : 's'} non affichée${count === 1 ? '' : 's'} — les plus anciennes`,
  copyGeometry: 'Copier la géométrie',
  geometryCopied: 'La géométrie est dans le presse-papiers, en GeoJSON.',
  discard: 'Abandonner',
  discardAsk: 'Sa géométrie est perdue — copie-la d’abord pour la garder.',
  discardIt: 'Oui, abandonner',
  keepIt: 'Garder',
  discarded: 'La modification refusée est abandonnée.',

  /** les modifications en attente, gardées dans un fichier et ramenées d’un fichier (proposition, §10) */
  keepEdits: 'Les garder dans un fichier',
  bringEdits: 'Ramener des modifications d’un fichier…',
  /** ce qui a été gardé, et où — elles attendent toujours ici: garder n’est pas retirer */
  keptEdits: (count: number, path: string) =>
    `${count} modification${count === 1 ? '' : 's'} gardée${count === 1 ? '' : 's'} dans ${path}. Elles attendent toujours ici d’être envoyée${count === 1 ? '' : 's'}.`,
  keptNothing: 'Rien n’attend d’être gardé.',
  /** ce qui est revenu d’un fichier: ça attend d’être envoyé à nouveau — et ce qui n’a pas pu être lu */
  broughtBack: ({ kept, broken }: { kept: number; broken: number }) =>
    [
      kept === 0 ?
        'Aucune modification n’a été ramenée.'
      : `${kept} modification${kept === 1 ? ' a été ramenée — elle attend' : 's ont été ramenées — elles attendent'} d’être envoyée${kept === 1 ? '' : 's'}.`,
      broken === 0 ? null : (
        `${broken} modification${broken === 1 ? ' n’a pas pu être lue et a été' : 's n’ont pas pu être lues et ont été'} laissée${broken === 1 ? '' : 's'} de côté.`
      ),
    ]
      .filter((part) => part !== null)
      .join(' '),

  localData: 'Données locales',
  localDataHolds: (size: string, projects: number, places: number) =>
    `${size} sur cet ordinateur — ${fr.projects(projects)}, ${fr.places(places)}`,
  dataOf: (whose: string) => `Ce sont les données de ${whose}.`,
  projectCounts: (subprojects: number, places: number, chosen: number | null) =>
    [
      fr.subprojects(subprojects),
      fr.places(places),
      // combien d’entre eux le SIG offre (l’ensemble de travail) — rien à choisir là où un projet n’en a aucun
      ...(subprojects === 0 ?
        []
      : [chosen === null ? fr.allInGis : fr.chosenInGis(chosen, subprojects)]),
    ].join(', '),
  removeData: 'Retirer les données locales…',
  removeAsk: (whose: string | null) =>
    `${whose === null ? 'Les données locales' : `Les données de ${whose}`} sont retirées de cet ordinateur: chaque projet et chaque lieu, et les modifications que le serveur n’a pas encore acceptées.`,
  /** ce que le retrait fait perdre — la manière de le garder est dite juste après, dans la demande */
  removeLoses: (count: number) =>
    `${count} modification${count === 1 ? '' : 's'} que le serveur n’a pas acceptée${count === 1 ? '' : 's'} ${count === 1 ? 'sera perdue' : 'seront perdues'} par ce retrait.`,
  removeAnew: 'Le compagnon télécharge ensuite tes données à nouveau.',
  removeKeeps:
    'Tu restes connecté. Un SIG connecté à cette base de données perd sa connexion.',
  removeIt: 'Retirer',
  removeDiscarding: (count: number) =>
    `Retirer, en abandonnant ${count} modification${count === 1 ? '' : 's'}`,
  removed: 'Les données locales sont retirées.',
  /** la demande, là où des modifications seraient perdues: le fichier d’abord — le bureau dit où */
  removeKeepFirst: 'Les garder d’abord dans un fichier',
  /** …et là où aucun agent ne sert, donc rien ne peut être gardé d’ici */
  removeKeepHow: (signedIn: boolean) =>
    signedIn ?
      'Pour les garder dans un fichier, démarre d’abord l’agent.'
    : 'Pour les garder dans un fichier, connecte-toi d’abord.',

  /** l’ensemble de travail: quels sous-projets d’un projet le SIG offre (agent/workingSet.ts) — dans apflora, un sous-projet est une espèce. Rien n’est moins téléchargé: les lignes restent, les couches sont moins nombreuses */
  allInGis: 'tous dans le SIG',
  chosenInGis: (chosen: number, of: number) =>
    `${chosen} sur ${of} dans le SIG`,
  /** le bouton à côté d’un projet dans la carte des données locales, là où un agent sert */
  chooseSubprojects: 'Choisir des sous-projets…',
  /** ce qu’un choix signifie: dit dans la sélection, sous ce qui a été collé */
  choiceWhat:
    'Le SIG n’offre que les couches des sous-projets choisis. Les couches des autres le quittent — un projet QGIS qui les a enregistrées les perd jusqu’à ce qu’ils soient choisis à nouveau. Rien n’est supprimé, et les modifications sont envoyées tout de même.',
  /** la sélection des sous-projets d’un projet (SubprojectPicker.tsx) */
  readingSubprojects: 'Les sous-projets sont en cours de lecture…',
  inTheGis: 'Sous-projets dans le SIG',
  search: 'Chercher par nom',
  noneFound: 'Aucun sous-projet de ce projet ne porte ce nom.',
  chooseAll: 'Tous',
  chooseNone: 'Aucun',
  /** …de ceux que la recherche liste */
  chooseFound: (count: number) => `Choisir les ${count} trouvés`,
  /** le chemin pour une liste de noms — une liste d’espèces: collée, un par ligne, chacun reconnu sur son nom entier */
  pasteNames: 'Colle des noms, un par ligne',
  chooseThem: 'Les choisir',
  pasted: (found: number, notFound: string[]) =>
    [
      `${found} sous-projet${found === 1 ? '' : 's'} choisi${found === 1 ? '' : 's'}.`,
      notFound.length === 0 ?
        null
      : `${notFound.length === 1 ? 'Introuvable' : 'Introuvables'}: ${notFound.join(', ')}.`,
    ]
      .filter((part) => part !== null)
      .join(' '),
  chosenOf: (chosen: number, of: number) =>
    `${chosen} sur ${of} choisi${chosen === 1 ? '' : 's'}`,
  apply: 'Appliquer',
  cancel: 'Annuler',
  /** ce qu’un choix a donné — l’avis dès qu’il est fait */
  choiceMade: (what: {
    chosen: number | null
    of: number
    dropped: number
    created: number
  }) =>
    what.chosen === null ?
      `Chaque sous-projet du projet est de nouveau dans le SIG${what.created === 0 ? '' : ` — ${layersDone(what.created, 'couche faite', 'couches faites')}`}.`
    : `${what.chosen} sur ${what.of} sous-projets dans le SIG${saidLayers([
        what.dropped === 0 ?
          null
        : layersDone(what.dropped, 'couche partie', 'couches parties'),
        what.created === 0 ?
          null
        : layersDone(what.created, 'couche faite', 'couches faites'),
      ])}.`,

  connections: 'Connexions',
  inUse: (active: number, max: number, queued: number) =>
    `${active} sur ${max} utilisées, ${queued} en attente`,
  host: 'Hôte',
  port: 'Port',
  database: 'Base de données',
  user: 'Utilisateur',
  password: 'Mot de passe',
  copy: 'Copier la chaîne de connexion',
  copied: 'La chaîne de connexion est dans le presse-papiers.',
  notCopied: 'La chaîne de connexion n’a pas pu être copiée.',

  inQgis: 'Dans QGIS',
  qgisSteps: [
    'Couche ▸ Ajouter une couche ▸ Ajouter des couches PostGIS…, puis Nouveau.',
    'Dans la fenêtre de connexion, champ par champ:',
    `Tester la connexion, puis OK. Connecter, ouvrir le schéma ${GIS_SCHEMA}, cocher les couches, puis Ajouter.`,
    'QGIS prend de lui-même la clé de chaque couche — la première colonne. Là où une Clé primaire est demandée, c’est celle nommée à côté de la couche.',
    'Ou dans le panneau Explorateur: PostgreSQL, la connexion, le schéma, double-cliquer sur une couche.',
  ],
  qgisWindowAt: 1,
  qgisWindow: [
    ['Nom', 'comme tu veux'],
    ['Service', 'laisser vide'],
    ['Hôte, Port, Base de données', 'les trois valeurs ci-dessus'],
    ['SSL mode', 'le laisser sur prefer'],
    ['Session ROLE', 'laisser vide'],
    [
      'Authentification',
      'l’onglet De base: Nom d’utilisateur et Mot de passe comme ci-dessus, avec Stocker coché pour les deux — sinon QGIS les demande à chaque démarrage',
    ],
    ['Les cases à cocher', 'comme elles sont'],
  ],
  layersHow:
    'Une couche par projet, sous-projet et niveau de lieu, nommée comme l’application la nomme: le projet, puis le sous-projet, puis le niveau, puis la forme — apflora_migrated_abies_alba_mill_populations_points, apflora_migrated_abies_alba_mill_population_actions_points, apflora_migrated_abies_alba_mill_population_checks_points. Les périmètres des projets sont projects.',
  layersHere: 'Les couches de cette base de données:',
  key: (column: string) => `clé ${column}`,
  fromGis:
    'Seules les géométries sont modifiées depuis le SIG. Chaque modification va dans l’application et apparaît sous «\u00a0Modifications\u00a0». Les autres schémas sont ceux du compagnon.',
  otherGis:
    'ArcGIS Pro n’a pas encore été testé avec ce compagnon, mais nous supposons qu’il fonctionne. Si tu possèdes ArcGIS Pro, dis-nous s’il fonctionne ou comment il échoue.',
  tryIt: 'Le guide du test explique comment:',
  testersGuide: TESTERS_GUIDES,

  pause: 'Mettre la synchronisation en pause',
  resume: 'Reprendre la synchronisation',
  restart: 'Redémarrer l’agent',
  openData: 'Ouvrir le répertoire des données',

  /** si le compagnon démarre avec l’ordinateur — non par défaut, à toi de choisir (proposition, §6) */
  startWithComputer: 'Démarrer avec l’ordinateur',
  /** ce que cela signifie: le compagnon travaille à chaque ouverture de session — sans se montrer, là où il a une icône */
  startWithComputerHow: (tray: boolean) =>
    tray ?
      'À chaque ouverture de session, le compagnon démarre et se synchronise en arrière-plan; sa fenêtre reste fermée et s’ouvre depuis son icône.'
    : 'À chaque ouverture de session, le compagnon démarre dans une fenêtre et se synchronise.',

  signIn: 'Se connecter',
  signingIn: 'Connexion…',
  waitingForBrowser:
    'Le navigateur est ouvert sur la page de connexion. Termine la connexion là-bas — le compagnon renonce au bout de cinq minutes.',
  whatItIs: [
    'Ce compagnon te permet de modifier des géométries de promote-species.app («\u00a0l’application\u00a0») dans ton propre logiciel SIG.',
    'Le compagnon garde une copie de tes données, synchronisée en continu, dans une base de données sur cet ordinateur. Tu peux connecter ton SIG à cette copie, puis modifier les **géométries** de tes projets, lieux, actions et contrôles. Le compagnon envoie chaque modification à l’application.',
    'Tout le reste se modifie dans l’application (créer et supprimer des lignes, modifier les champs autres que la géométrie).',
  ],
  signInHow:
    'La connexion ouvre le navigateur. Autorise-la là-bas, et le compagnon crée la copie.',
  signedInAs: (user: { email: string; name: string }) =>
    `Connecté en tant que ${user.email}${user.name !== '' && user.name !== user.email ? ` (${user.name})` : ''}`,
  sessionOnly:
    'Connecté pour cette session seulement: cet ordinateur n’a pas d’endroit sûr pour garder la connexion, donc rien n’est gardé. Connecte-toi à nouveau après la fin du compagnon.',
  signOut: 'Se déconnecter',
  signedOut: 'Déconnecté. La base de données locale reste en place.',

  log: 'Journal',
  nothingSaid: 'L’agent n’a encore rien dit.',

  /** le rapport pour qui aide un utilisateur (proposition, §10): copié, jamais montré */
  copyDiagnostics: 'Copier le diagnostic pour l’assistance',
  diagnosticsWhat:
    'Versions, l’état de la synchronisation et la fin du journal — aucun jeton, aucune géométrie, aucune donnée d’une ligne.',
  diagnosticsCopied: 'Le diagnostic est dans le presse-papiers.',

  about: (app: {
    version: string
    electron: string
    node: string
    platform: string
  }) =>
    `PS GIS companion ${app.version} · Electron ${app.electron} · Node ${app.node} · ${app.platform}`,
  agent: (pid: number, startedAt: string) =>
    `Agent ${pid}, démarré à ${startedAt}`,
  dataDir: (dir: string) => `Répertoire des données: ${dir}`,
  /** une version plus récente que celle-ci existe — une ligne, avec le lien vers son programme d’installation */
  updateReady: (version: string) => `Une mise à jour est prête: ${version}`,
  download: 'Télécharger',
  /** où le serveur a refusé une forme (shape) et où aucune version plus récente n’est connue: le chemin vers les versions du dépôt */
  newestRelease: 'Dernière version',
}
