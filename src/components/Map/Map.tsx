import { useRef, useEffect } from 'react'
import type { ComponentType } from 'react'
import 'leaflet'
import 'proj4'
import type { LatLngTuple, Map as LeafletMap } from 'leaflet'
import { MapContainer } from 'react-leaflet'
import { useAtomValue } from 'jotai'

import { useElementSize } from '../../modules/useElementSize.ts'

import 'leaflet/dist/leaflet.css'

import { Layers } from './layers/index.tsx'
import { LocationMarker } from './LocationMarker.tsx'
// import { tableNameFromIdField } from '../../modules/tableNameFromIdField.ts'
import { DrawControl } from './DrawControl/index.tsx'
import { BoundsListener } from './BoundsListener.tsx'
import { OfflineMapCoverage } from './OfflineMapCoverage.tsx'
import { OfflineMapStatus } from './OfflineMapStatus.tsx'
// import { Control } from './Control.tsx'
import { BottomRightControl as BottomRightControlWithProps } from './BottomRightControl/index.tsx'
import { ClickListener } from './ClickListener/index.tsx'
import { ErrorBoundary } from '../shared/ErrorBoundary.tsx'
import { InfoMarker } from './RightMenuDrawer/Marker.tsx'
import { CenterMarker } from './CenterMarker.tsx'
import {
  mapLocateAtom,
  mapInfoAtom,
  mapShowCenterAtom,
} from '../../store.ts'
import { useUrlMapViewport } from '../../modules/useUrlMapViewport.ts'
import styles from './Map.module.css'

// BottomRightControl receives position/visible props at runtime
// but does not use them (yet?)
const BottomRightControl = BottomRightControlWithProps as ComponentType<{
  position: string
  visible: boolean
}>

export const Map = () => {
  const mapShowCenter = useAtomValue(mapShowCenterAtom)
  const mapIsLocating = useAtomValue(mapLocateAtom)
  const mapInfo = useAtomValue(mapInfoAtom)
  // url params win, localStorage atoms are the fallback (see the hook)
  const urlViewport = useUrlMapViewport()
  const initialCenter = urlViewport.center
  const initialZoom = urlViewport.zoom

  const mapRef = useRef<LeafletMap | null>(null)

  // Issue: map is not drawn correctly on first render
  // Solution: invalidateSize() after first render and on resize
  const { ref: resizeRef, width, height } = useElementSize<HTMLDivElement>({
    delay: 300,
  })
  useEffect(() => {
    mapRef.current?.invalidateSize()
  }, [width, height])

  // TODO: this does not seem to do anything useful
  // useEffect(() => {
  //   if (!db) return
  //   const run = async () => {
  //     await tableNameFromIdField({ idField: 'project_id', db })
  //   }
  //   run()
  // }, [db])

  // const bounds = [
  //   [47.159, 8.354],
  //   [47.696, 8.984],
  // ]

  return (
    <ErrorBoundary>
      <div className={styles.outerContainer} ref={resizeRef} id="map">
        <MapContainer
          zoomControl={false}
          className={`${styles.mapContainer} map-container`}
          maxZoom={22}
          // minZoom={0}
          // bounds={bounds}
          center={initialCenter as LatLngTuple}
          zoom={initialZoom}
          ref={mapRef}
        >
          {mapIsLocating && <LocationMarker />}
          <ClickListener />
          <Layers />
          <DrawControl />
          <BottomRightControl position="bottomright" visible={true} />
          <BoundsListener />
          <OfflineMapCoverage />
          <OfflineMapStatus />
          {mapInfo && <InfoMarker mapInfo={mapInfo} />}
          {mapShowCenter && <CenterMarker />}
        </MapContainer>
      </div>
    </ErrorBoundary>
  )
}
