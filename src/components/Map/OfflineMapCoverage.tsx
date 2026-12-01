// Outlines on the map: the downloaded areas while the connection is bad or
// the map is on the device only, and the current view while the user picks an
// area in the download view.
import { useEffect, useRef } from 'react'
import { Rectangle, useMap, useMapEvents } from 'react-leaflet'
import type { Rectangle as LeafletRectangle } from 'leaflet'
import { useSearch } from '@tanstack/react-router'
import { useAtomValue } from 'jotai'

import {
  effectiveMapConnectivityAtom,
  offlineMapRegionsAtom,
  offlineMapsTabAtom,
} from '../../store.ts'
import { OFFLINE_MAPS_DRAWER_TAB } from './LeftMenuDrawer/OfflineMaps/useOpenOfflineMaps.ts'

const downloadedStyle = {
  color: '#2a7a2a',
  weight: 2,
  dashArray: '6 6',
  fill: false,
}
const pickingStyle = {
  color: '#b03a0c',
  weight: 2,
  dashArray: '4 4',
  fill: false,
}

export const OfflineMapCoverage = () => {
  const regions = useAtomValue(offlineMapRegionsAtom)
  const state = useAtomValue(effectiveMapConnectivityAtom)
  const tab = useAtomValue(offlineMapsTabAtom)
  const { leftMapDrawerTab = 'layers' } = useSearch({ strict: false }) as {
    leftMapDrawerTab?: string
  }
  const picking =
    leftMapDrawerTab === OFFLINE_MAPS_DRAWER_TAB && tab === 'download'

  const map = useMap()
  const viewRef = useRef<LeafletRectangle | null>(null)
  useEffect(() => {
    viewRef.current?.setBounds(map.getBounds())
  }, [map, picking])
  useMapEvents({
    move: () => viewRef.current?.setBounds(map.getBounds()),
    zoom: () => viewRef.current?.setBounds(map.getBounds()),
  })

  return (
    <>
      {picking && (
        <Rectangle
          ref={viewRef}
          bounds={map.getBounds()}
          pathOptions={pickingStyle}
          interactive={false}
        />
      )}
      {(state !== 'online' || picking) &&
        regions.map((region) => (
          <Rectangle
            key={region.offline_map_id}
            bounds={[
              [region.bounds.swLat, region.bounds.swLng],
              [region.bounds.neLat, region.bounds.neLng],
            ]}
            pathOptions={downloadedStyle}
            interactive={false}
          />
        ))}
    </>
  )
}
