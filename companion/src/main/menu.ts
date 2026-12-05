import type { SupervisorView } from './supervisor.ts'
import { APP_NAME, stateLine } from './state.ts'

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
      { id: 'show', label: 'Show window', enabled: true },
      { id: 'status', label: stateLine(view), enabled: false },
      { id: 'signIn', label: 'Sign in…', enabled: true },
      { id: 'quit', label: 'Quit', enabled: true },
    ]
  }
  return [
    { id: 'show', label: 'Show window', enabled: true },
    { id: 'status', label: stateLine(view), enabled: false },
    {
      id: 'toggle',
      label: view.phase === 'paused' ? 'Resume syncing' : 'Pause syncing',
      enabled: view.phase === 'running' || view.phase === 'paused',
    },
    // the way out of refused, failed and stopped — and a new start while it runs
    {
      id: 'restart',
      label: 'Restart agent',
      enabled:
        live ||
        view.phase === 'stopped' ||
        view.phase === 'refused' ||
        view.phase === 'failed',
    },
    {
      id: 'signOut',
      label: 'Sign out',
      // while one ends or is about to be started, there is nothing to end
      enabled:
        live ||
        view.phase === 'stopped' ||
        view.phase === 'refused' ||
        view.phase === 'failed',
    },
    { id: 'quit', label: 'Quit', enabled: true },
  ]
}
