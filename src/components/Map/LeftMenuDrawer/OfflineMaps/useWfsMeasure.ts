// What a WFS layer holds in the view — counted, and what its features weigh
// and take — for the download view's numbers
// (offline-maps-wms-wfs-proposal.md, D8). One count and one sample of twenty
// features per area; recounted when the view comes to rest.
import { useEffect, useState } from 'react'
import { useDebounce } from 'use-debounce'
import { useLiveQuery } from '@electric-sql/pglite-react'

import {
  measureWfsArea,
  wfsBoxOf,
  wfsCrsOf,
  type WfsConfig,
  type WfsMeasure,
} from '../../../../modules/offlineMaps/wfs.ts'
import type { OfflineBounds } from '../../../../modules/offlineMaps/types.ts'

export type WfsMeasureState = WfsMeasure & {
  // the service did not answer: nothing is known
  failed: boolean
}

const crsSql = `SELECT proj4 FROM crs WHERE code = $1`

// null while nothing is known — for this area
export const useWfsMeasure = (
  config: WfsConfig | null,
  bounds: OfflineBounds | null,
  // only a layer that is selected is measured
  active: boolean,
): WfsMeasureState | null => {
  const [resting] = useDebounce(bounds, 600)
  const code = config && active ? wfsCrsOf(config) : null
  const crs = useLiveQuery<{ proj4: string | null }>(crsSql, code ? [code] : [])
  const proj4OfCrs =
    crs === undefined ? undefined : (crs.rows[0]?.proj4 ?? null)
  // what a measure belongs to: the request, the area and its CRS
  const key =
    config && resting && active && proj4OfCrs !== undefined ?
      `${config.url}|${config.typeName}|${config.version}|${config.outputFormat}|${config.crs}|${JSON.stringify(resting)}|${proj4OfCrs}`
    : null
  const [taken, setTaken] = useState<{
    key: string
    measure: WfsMeasureState
  } | null>(null)

  useEffect(() => {
    if (!key || !config || !resting || proj4OfCrs === undefined) return
    let current = true
    measureWfsArea(config, wfsBoxOf(resting, proj4OfCrs))
      .then((result) => {
        if (current) setTaken({ key, measure: { ...result, failed: false } })
      })
      .catch(() => {
        if (current) {
          setTaken({
            key,
            measure: {
              count: null,
              bytesPerFeature: null,
              msPerFeature: null,
              failed: true,
            },
          })
        }
      })
    return () => {
      current = false
    }
  }, [key, config, resting, proj4OfCrs])
  return taken?.key === key ? taken.measure : null
}
