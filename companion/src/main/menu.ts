import type { SupervisorView } from './supervisor.ts'
import { APP_NAME, inLanguage, stateLine, type InLanguages } from './state.ts'

/**
 * The tray's menu and tooltip — decided here, without Electron, from what the
 * supervisor sees of the agent. Closing the window, pausing the sync, signing
 * out and stopping the database are different things
 * (local-postgis-sync-proposal.md, §6): the tray has the second and the
 * third, and quitting the app is the fourth.
 */

export type MenuId =
  | 'show'
  | 'status'
  | 'toggle'
  | 'restart'
  | 'signIn'
  | 'signOut'
  | 'quit'

export type MenuItem = {
  id: MenuId
  label: string
  enabled: boolean
}

/** what the entries say, in every language (state.ts) */
const labels: Record<
  'show' | 'signIn' | 'quit' | 'pause' | 'resume' | 'restart' | 'signOut',
  InLanguages
> = {
  show: {
    en: 'Show window',
    de: 'Fenster zeigen',
    fr: 'Afficher la fenêtre',
    it: 'Mostra la finestra',
  },
  signIn: {
    en: 'Sign in…',
    de: 'Anmelden…',
    fr: 'Se connecter…',
    it: 'Accedi…',
  },
  quit: { en: 'Quit', de: 'Beenden', fr: 'Quitter', it: 'Esci' },
  pause: {
    en: 'Pause syncing',
    de: 'Synchronisation anhalten',
    fr: 'Mettre la synchronisation en pause',
    it: 'Metti in pausa la sincronizzazione',
  },
  resume: {
    en: 'Resume syncing',
    de: 'Synchronisation fortsetzen',
    fr: 'Reprendre la synchronisation',
    it: 'Riprendi la sincronizzazione',
  },
  restart: {
    en: 'Restart agent',
    de: 'Agent neu starten',
    fr: 'Redémarrer l’agent',
    it: 'Riavvia l’agente',
  },
  signOut: {
    en: 'Sign out',
    de: 'Abmelden',
    fr: 'Se déconnecter',
    it: 'Disconnetti',
  },
}

const label = (id: keyof typeof labels): string => inLanguage(labels[id])

export const tooltipOf = (view: SupervisorView): string =>
  `${APP_NAME} — ${stateLine(view).toLowerCase()}`

export const menuOf = (view: SupervisorView): MenuItem[] => {
  const live =
    view.phase === 'running' ||
    view.phase === 'paused' ||
    view.phase === 'starting'
  if (view.phase === 'signedOut') {
    // nothing is started again from here: signing in is the way on
    return [
      { id: 'show', label: label('show'), enabled: true },
      { id: 'status', label: stateLine(view), enabled: false },
      { id: 'signIn', label: label('signIn'), enabled: true },
      { id: 'quit', label: label('quit'), enabled: true },
    ]
  }
  return [
    { id: 'show', label: label('show'), enabled: true },
    { id: 'status', label: stateLine(view), enabled: false },
    {
      id: 'toggle',
      label: label(view.phase === 'paused' ? 'resume' : 'pause'),
      enabled: view.phase === 'running' || view.phase === 'paused',
    },
    // the way out of refused, failed and stopped — and a new start while it runs
    {
      id: 'restart',
      label: label('restart'),
      enabled:
        live ||
        view.phase === 'stopped' ||
        view.phase === 'refused' ||
        view.phase === 'failed',
    },
    {
      id: 'signOut',
      label: label('signOut'),
      // while one ends or is about to be started, there is nothing to end
      enabled:
        live ||
        view.phase === 'stopped' ||
        view.phase === 'refused' ||
        view.phase === 'failed',
    },
    { id: 'quit', label: label('quit'), enabled: true },
  ]
}
