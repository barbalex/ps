import type { SupervisorView } from './supervisor.ts'

/**
 * The agent's state in words — the tray's tooltip, the tray's menu and the
 * window's headline all say it the same way. Pure: the window imports it
 * too (src/renderer/), so it reads nothing of Electron.
 */

export const APP_NAME = 'PS GIS companion'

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
      return 'gone'
    case 'refused':
    case 'failed':
      return 'bad'
    case 'restarting':
      return 'bad'
  }
}

/** the agent's state in a word or two — the window's badge */
export const stateWord = ({ phase, status }: SupervisorView): string => {
  switch (phase) {
    case 'starting':
      return 'Starting'
    case 'stopping':
      return 'Stopping'
    case 'stopped':
      return 'Stopped'
    case 'paused':
      return 'Paused'
    case 'refused':
      return 'Not started'
    case 'restarting':
      return 'Restarting'
    case 'failed':
      return 'Failed'
    case 'running':
      if (status === null) return 'Running'
      if (status.sync.retryAt !== null) return 'Waiting for the service'
      if (!status.sync.applied) {
        return `Syncing — ${status.sync.appliedStages} of ${status.sync.stages} stages`
      }
      return status.sync.upToDate ? 'Up to date' : 'Catching up'
  }
}

/**
 * Why the state is what it is — the agent's own words where it said, the
 * supervisor's where it did not. The window shows it as a line of its own
 * under its badge (a reason is a sentence, and a badge is cut short); the
 * tray's menu puts it behind the state.
 */
export const stateWhy = ({ phase, reason }: SupervisorView): string | null => {
  if (reason !== null) return reason
  switch (phase) {
    case 'refused':
    case 'failed':
      return 'without saying why'
    case 'restarting':
      return 'it went away'
    default:
      return null
  }
}

/** the agent's state in a line — the tray's */
export const stateLine = (view: SupervisorView): string => {
  const why = stateWhy(view)
  if (why === null) return stateWord(view)
  return view.phase === 'refused' || view.phase === 'failed' ?
      `${stateWord(view)}: ${why}`
    : `${stateWord(view)} — ${why}`
}
