// Which background is chosen and how to choose another one: the Hintergrundkarte
// section and the offline maps ("Anzeigen" of a downloaded area) share this.
import { useContext } from 'react'
import { useAtom } from 'jotai'
import { useParams } from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'

import { useUrlLayers } from '../../../../../modules/useUrlLayers.ts'
import { ThemeBackground } from '../../../../../modules/themeBackground.ts'
import { mapLayerSortingAtom } from '../../../../../store.ts'
import {
  canonicalBackgroundId,
  isBackgroundLayerId,
} from '../../../layers/backgroundLayers.ts'

// background tile layers of the project (tile_layers with is_background):
// their presentation is created with the layer, so they can be listed here
const tileBackgroundsSql = `
    SELECT tl.label, lp.layer_presentation_id
    FROM tile_layers tl
      JOIN layer_presentations lp ON tl.tile_layer_id = lp.tile_layer_id
    WHERE tl.project_id = $1
      AND tl.is_background = TRUE
    ORDER BY coalesce(tl.label, tl.tile_layer_id::text)`

export type TileBackground = {
  label: string | null
  layer_presentation_id: string
}

export const usePickBackground = () => {
  const defaultBackgroundLayerId = useContext(ThemeBackground)
  const { projectId = '99999999-9999-9999-9999-999999999999' } = useParams({
    strict: false,
  })
  const { layers: effectiveLayers, isOverridden, setLayers } = useUrlLayers()
  const [mapLayerSorting, setMapLayerSorting] = useAtom(mapLayerSortingAtom)

  const resTileBackgrounds = useLiveQuery(tileBackgroundsSql, [projectId])
  const tileBackgrounds = (resTileBackgrounds?.rows ??
    []) as unknown as TileBackground[]
  const tileBackgroundIds = tileBackgrounds.map(
    (tb) => tb.layer_presentation_id,
  )

  const isBackgroundId = (id: string) =>
    isBackgroundLayerId(id) || tileBackgroundIds.includes(id)

  // the chosen background is whichever background id (pseudo or tile layer)
  // the effective render list contains; if none (e.g. a hand-crafted
  // ?layers= link), the default counts as chosen
  const currentId = canonicalBackgroundId(
    effectiveLayers.find(isBackgroundId) ?? defaultBackgroundLayerId,
  )

  const pick = (id: string) => {
    if (id === currentId) return
    // replace the current background id with the picked one; if the list
    // has none, append the picked one at the end (lowest pane = base)
    const swap = (list: string[]) =>
      list.some(isBackgroundId) ?
        list.map((ls) => (isBackgroundId(ls) ? id : ls))
      : [...list, id]
    // an active ?layers= override is the render list: write the param like
    // the other layer toggles do, the sorting atom otherwise
    if (isOverridden) {
      setLayers(swap(effectiveLayers))
    } else {
      setMapLayerSorting(swap(mapLayerSorting))
    }
  }

  return { currentId, pick, tileBackgrounds }
}
