import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import { CHANNELS, type Bridge, type CompanionView } from './bridge.ts'

/**
 * The window's one bridge to the main process: `window.companion`. It
 * exposes exactly the calls of bridge.ts — the narrow allowlist — and
 * nothing of Node or Electron. The window runs sandboxed, with context
 * isolation and without Node (window.ts).
 */

export type CompanionApi = Omit<Bridge, 'view'> & {
  view(): Promise<CompanionView>
  /** the view whenever it changes; returns what ends the telling */
  onView(listener: (view: CompanionView) => void): () => void
}

const api: CompanionApi = {
  view: () => ipcRenderer.invoke(CHANNELS.view),
  onView(listener) {
    // the event itself stays here: the window gets the view and nothing else
    const told = (_event: IpcRendererEvent, view: CompanionView) =>
      listener(view)
    ipcRenderer.on(CHANNELS.view, told)
    return () => {
      ipcRenderer.removeListener(CHANNELS.view, told)
    }
  },
  pause: () => ipcRenderer.invoke(CHANNELS.pause),
  resume: () => ipcRenderer.invoke(CHANNELS.resume),
  stop: () => ipcRenderer.invoke(CHANNELS.stop),
  restart: () => ipcRenderer.invoke(CHANNELS.restart),
  logs: (count) => ipcRenderer.invoke(CHANNELS.logs, count),
  openDataDirectory: () => ipcRenderer.invoke(CHANNELS.openDataDirectory),
  signIn: () => ipcRenderer.invoke(CHANNELS.signIn),
  signOut: () => ipcRenderer.invoke(CHANNELS.signOut),
  overview: () => ipcRenderer.invoke(CHANNELS.overview),
  diagnostics: () => ipcRenderer.invoke(CHANNELS.diagnostics),
  keepEdits: () => ipcRenderer.invoke(CHANNELS.keepEdits),
  bringEdits: () => ipcRenderer.invoke(CHANNELS.bringEdits),
  subprojects: (projectId) =>
    ipcRenderer.invoke(CHANNELS.subprojects, projectId),
  chooseSubprojects: (projectId, subprojectIds) =>
    ipcRenderer.invoke(CHANNELS.chooseSubprojects, projectId, subprojectIds),
  startWithComputer: (on) => ipcRenderer.invoke(CHANNELS.startWithComputer, on),
  discardEdit: (id) => ipcRenderer.invoke(CHANNELS.discardEdit, id),
  removeData: (discardEdits) =>
    ipcRenderer.invoke(CHANNELS.removeData, discardEdits),
  quit: () => ipcRenderer.invoke(CHANNELS.quit),
}

contextBridge.exposeInMainWorld('companion', api)
