import { createContext } from 'react'

import { POSITRON_LAYER_PRESENTATION_ID } from './backgroundIds.ts'
export { POSITRON_LAYER_PRESENTATION_ID }
export const DARK_MATTER_LAYER_PRESENTATION_ID =
  'cccccccc-cccc-cccc-cccc-cccccccccccc'

export const ThemeBackground = createContext<string>(
  POSITRON_LAYER_PRESENTATION_ID,
)
