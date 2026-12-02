/// <reference types="vite/client" />

// injected at build time (vite.config.ts define) from package.json version
declare const __APP_VERSION__: string

declare module 'virtual:marker-symbol-assets' {
  /** IconTree JSON dictionaries indexed by unsigned FNV-1a(name) % 64. */
  export const markerShardUrls: string[]
  /** A JSON array of all react-icons/md export names, sorted by name. */
  export const catalogUrl: string
}

interface ImportMetaEnv {
  readonly VITE_APP_ADMIN_EMAILS?: string
  readonly VITE_ERROR_TELEMETRY?: string
  readonly VITE_CARTO_BASEMAPS_KEY?: string
  readonly VITE_CARTO_BASEMAPS_KEY_LOCALHOST?: string
  readonly VITE_ESRI_BASEMAPS_KEY?: string
  readonly VITE_ESRI_BASEMAPS_KEY_LOCALHOST?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

// Extend Window interface for development debugging
interface Window {
  __pglite_db__?: import('@electric-sql/pglite').PGlite
  __jotai_store__?: import('jotai').createStore
}
