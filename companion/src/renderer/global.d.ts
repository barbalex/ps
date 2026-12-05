import type { CompanionApi } from '../main/preload.ts'

/**
 * What the window is given of the main process: `window.companion`, exposed
 * by src/main/preload.ts. Absent where the page is opened outside the
 * companion; nothing else of Electron or Node is in the window.
 */
declare global {
  interface Window {
    readonly companion?: CompanionApi
  }
}

export {}
