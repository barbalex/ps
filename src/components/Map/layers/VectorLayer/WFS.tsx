import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useMap, useMapEvents } from 'react-leaflet'
import type * as L from 'leaflet'
import XMLViewer from 'react-xml-viewer'
import { MdClose } from 'react-icons/md'
import { useDebounce, useDebouncedCallback } from 'use-debounce'
import proj4 from 'proj4'
import reproject from 'reproject'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtomValue, useSetAtom } from 'jotai'

import { VectorFeatures } from './VectorFeatures.tsx'
import type { VectorProps } from './index.tsx'
import {
  viewportParams,
  VIEWPORT_ENVELOPE_DEBOUNCE_MS,
} from '../viewportEnvelope.ts'
import {
  offlineWfsFeature,
  offlineWfsFeaturesSql,
  type OfflineWfsRow,
} from '../../../../modules/offlineMaps/offlineWfsStore.ts'

import type Crs from '../../../../models/public/Crs.ts'

import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Dialog,
  DialogSurface,
  DialogTitle,
  DialogBody,
  DialogActions,
  DialogContent,
  Button,
} = fluentUiReactComponents

import { rememberWfsFeatureValues } from '../../../../modules/wfsDisplayByProperty.ts'
import { setShortTermOnlineFromFetchError } from '../../../../modules/setShortTermOnlineFromFetchError.ts'
import { httpGet } from '../../../../modules/httpGet.ts'
import {
  addNotificationAtom,
  effectiveMapConnectivityAtom,
  mapViewportBoundsAtom,
  offlineMapRegionsAtom,
  removeNotificationAtom,
} from '../../../../store.ts'
import styles from './WFS.module.css'

const xmlTheme = {
  attributeKeyColor: '#0074D9',
  attributeValueColor: '#2ECC40',
}

type Bbox = { minX: number; minY: number; maxX: number; maxY: number }

const bboxFromBounds = ({
  bounds,
  defaultCrs,
}: {
  bounds: L.LatLngBounds
  defaultCrs?: Crs | undefined
}): Bbox => {
  const ne = bounds.getNorthEast()
  const sw = bounds.getSouthWest()
  const usesDefaultCrs = !!defaultCrs && defaultCrs.code !== 'EPSG:4326'

  const [swX, swY] =
    usesDefaultCrs && defaultCrs ?
      proj4('EPSG:4326', defaultCrs.proj4!, [sw.lng, sw.lat])
    : [sw.lng, sw.lat]
  const [neX, neY] =
    usesDefaultCrs && defaultCrs ?
      proj4('EPSG:4326', defaultCrs.proj4!, [ne.lng, ne.lat])
    : [ne.lng, ne.lat]

  const minX = Math.min(swX, neX)
  const maxX = Math.max(swX, neX)
  const minY = Math.min(swY, neY)
  const maxY = Math.max(swY, neY)

  // 10 % padding: pans that stay inside the padded window need no refetch
  const padX = (maxX - minX) * 0.1
  const padY = (maxY - minY) * 0.1

  return {
    minX: minX - padX,
    minY: minY - padY,
    maxX: maxX + padX,
    maxY: maxY + padY,
  }
}

const bboxToString = (bbox: Bbox) =>
  `${bbox.minX},${bbox.minY},${bbox.maxX},${bbox.maxY}`

export const WFS = ({ layer, layerPresentation }: VectorProps) => {
  const addNotification = useSetAtom(addNotificationAtom)
  const removeNotification = useSetAtom(removeNotificationAtom)

  const db = usePGlite()
  const [error, setError] = useState<string | null | undefined>(undefined)
  const notificationIds = useRef<string[]>([])

  const wfsService = layer.wfs_services!

  const removeNotifs = useCallback(() => {
    for (const id of notificationIds.current) {
      removeNotification(id)
    }
    notificationIds.current = []
  }, [removeNotification])

  const map = useMap()
  // default_crs is of the form: "urn:ogc:def:crs:EPSG::4326"
  // extract the relevant parts for db.crs.code:
  const wfsDefaultCrsArray = wfsService.default_crs?.split(':').slice(-3)
  const wfsDefaultCrsCode =
    wfsDefaultCrsArray?.length === 3 ?
      [wfsDefaultCrsArray[0], wfsDefaultCrsArray[2]].join(':')
    : 'EPSG:4326'

  // the offline maps: the features of the downloaded areas that hold this
  // layer, read from the browser's table like an uploaded layer's. While the
  // connection is not online they are what the layer shows; online, the
  // server is asked and they stand in where it does not answer
  const connectivity = useAtomValue(effectiveMapConnectivityAtom)
  const regions = useAtomValue(offlineMapRegionsAtom)
  const rawBounds = useAtomValue(mapViewportBoundsAtom)
  const [bounds] = useDebounce(rawBounds, VIEWPORT_ENVELOPE_DEBOUNCE_MS)
  const areaIds = useMemo(
    () =>
      regions
        .filter(
          (region) =>
            region.status !== 'expired' &&
            region.layers.some(
              (other) =>
                other.kind === 'wfs' && other.layerId === layer.vector_layer_id,
            ),
        )
        .map((region) => region.offline_map_id),
    [regions, layer.vector_layer_id],
  )
  // nothing is asked where no downloaded area holds the layer
  const deviceRows = useLiveQuery<OfflineWfsRow>(
    offlineWfsFeaturesSql,
    areaIds.length ?
      [layer.vector_layer_id, areaIds, ...viewportParams(bounds)]
    : [],
  )
  const fromDevice = useMemo(
    () => (deviceRows?.rows ?? []).map(offlineWfsFeature),
    [deviceRows],
  )
  const deviceData = useMemo<GeoJSON.FeatureCollection | null>(
    () => ({ type: 'FeatureCollection', features: fromDevice }),
    [fromDevice],
  )
  // the latest, for a fetch that fails while online
  const deviceRef = useRef({ features: fromDevice, data: deviceData })
  deviceRef.current = { features: fromDevice, data: deviceData }

  // the padded bbox and zoom of the last successful fetch — used to skip
  // refetches when the viewport only moved within the fetched window
  const lastFetchRef = useRef<{ bbox: Bbox; zoom: number } | null>(null)

  const [data, setData] = useState<
    GeoJSON.FeatureCollection | null | undefined
  >(undefined)
  const fetchData = useCallback(
    async () => {
      const resCrs = await db.query(`SELECT * FROM crs WHERE code = $1`, [
        wfsDefaultCrsCode,
      ])
      const defaultCrs = resCrs?.rows?.[0] as Crs | undefined
      removeNotifs()
      const bbox = bboxFromBounds({ bounds: map.getBounds(), defaultCrs })
      const fetchZoom = map.getZoom()
      const notificationId = (await addNotification({
        title: `Lade Vektor-Karte '${layer.label}'...`,
        intent: 'info',
        timeout: 100000,
      } as Parameters<typeof addNotification>[0])) as string
      notificationIds.current = [notificationId, ...notificationIds.current]
      let res
      const outputFormat =
        wfsService.info_format?.toLowerCase?.().includes('json') ?
          wfsService.info_format
        : 'application/json'
      const params = {
        service: 'WFS',
        version: wfsService.version,
        request: 'GetFeature',
        typeName: layer.wfs_service_layer_name,
        srsName: wfsDefaultCrsCode ?? 'EPSG:4326',
        outputFormat,
        // seems that bbox expects the layers default crs
        // if not, returns 0 features
        bbox: bboxToString(bbox),
      }
      try {
        res = await httpGet(wfsService.url!, params)
      } catch (error) {
        // the request failed on the network level
        setShortTermOnlineFromFetchError(error)
        removeNotification(notificationId)
        console.error('VectorLayerWFS, network error:', {
          url: wfsService.url,
          error,
        })
        setError(undefined)
        // what the device holds of the viewport stands in
        if (!deviceRef.current.features.length) {
          return addNotification({
            title: `Fehler beim Laden der Geometrien für ${layer.label}`,
            body: (error as Error).message,
            intent: 'error',
          })
        }
        return setData(deviceRef.current.data)
      }
      if (!res.ok) {
        // the server responded with a status code that falls out of the range of 2xx
        removeNotification(notificationId)
        console.error('VectorLayerWFS, error:', {
          url: res.url,
          status: res.status,
          statusText: res.statusText,
          data: res.data,
        })
        // what the device holds of the viewport stands in
        if (deviceRef.current.features.length) {
          return setData(deviceRef.current.data)
        }
        // only strings can be rendered in the error dialog
        setError(typeof res.data === 'string' ? res.data : null)
        return addNotification({
          title: `Fehler beim Laden der Geometrien für ${layer.label}`,
          body: `${res.status} ${res.statusText}`,
          intent: 'error',
        })
      }
      removeNotifs()
      // remember the fetched window only after success — a failed fetch
      // must retry on the next viewport change
      lastFetchRef.current = { bbox, zoom: fetchZoom }
      // ISSUE: The only way querying by bbox seems to work is by using the layers default crs
      // BUT: the server returns the data in the layer's default crs too...
      // SOLUTION: reproject the data to EPSG:4326
      // console.log('VectorLayerWFS, fetchData', {
      //   data: res.data,
      //   defaultCrs,
      //   wfsDefaultCrsCode,
      // })
      const sourceData = res?.data as
        | (GeoJSON.FeatureCollection & {
            crs?: { properties?: { name?: string } } | null
          })
        | undefined
      const dataToProject = sourceData?.features ? sourceData : null
      const responseCrsName = sourceData?.crs?.properties?.name
      const responseEpsg =
        responseCrsName?.includes('EPSG') ?
          `EPSG:${responseCrsName.split(':').at(-1)}`
        : null
      const sourceCrsCode = responseEpsg ?? wfsDefaultCrsCode
      const sourceCrsRes =
        sourceCrsCode ?
          await db.query(`SELECT * FROM crs WHERE code = $1`, [sourceCrsCode])
        : null
      const sourceCrs =
        (sourceCrsRes?.rows?.[0] as Crs | undefined) ?? defaultCrs

      const reprojectedData =
        dataToProject && sourceCrs?.proj4 && sourceCrsCode !== 'EPSG:4326' ?
          reproject.reproject(
            dataToProject,
            sourceCrs.proj4,
            '+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs',
          )
        : dataToProject

      const nextData = (reprojectedData ??
        sourceData ??
        null) as GeoJSON.FeatureCollection | null
      // what the layer has loaded is the fallback for reading the values of a
      // field the service does not deliver
      rememberWfsFeatureValues(layer.vector_layer_id, nextData?.features)
      setData(nextData)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      addNotification,
      db,
      layer.label,
      layer.max_features,
      layer.wfs_service_layer_name,
      map,
      removeNotifs,
      wfsDefaultCrsCode,
      wfsService.info_format,
      wfsService.url,
      wfsService.version,
    ],
  )

  // refetch on viewport changes, debounced; skipped when the new viewport
  // lies within the padded bbox of the last fetch at the same zoom (pans
  // within the fetched window need no new request; zoom changes always
  // refetch because of server-side feature limits)
  const fetchIfViewportLeftWindow = useDebouncedCallback(() => {
    const last = lastFetchRef.current
    if (last && last.zoom === map.getZoom()) {
      const b = map.getBounds()
      const ne = b.getNorthEast()
      const sw = b.getSouthWest()
      // compare in 4326 — containment is checked against a fetch window in
      // the same projection only when no reprojected crs is in play; with a
      // projected crs a lat/lng check is a safe approximation for the small
      // padding involved (and simply triggers a refetch when unsure)
      if (
        sw.lng >= last.bbox.minX &&
        sw.lat >= last.bbox.minY &&
        ne.lng <= last.bbox.maxX &&
        ne.lat <= last.bbox.maxY
      ) {
        return
      }
    }
    fetchData()
  }, 600)

  // moveend covers pans, drags and zooms (leaflet fires it after zoomend).
  // Not online the server is not asked: the device shows
  const connectivityRef = useRef(connectivity)
  connectivityRef.current = connectivity
  useMapEvents({
    moveend: () => {
      if (connectivityRef.current === 'online') fetchIfViewportLeftWindow()
    },
  })

  useEffect(() => {
    if (connectivity === 'online') fetchData()
    // back from online: nothing asked anew — the device shows
  }, [fetchData, connectivity])

  // the shown data: the device's while the connection is not online, else
  // what the server gave
  const online = connectivity === 'online'
  const shown = online ? data : deviceData
  useEffect(() => {
    if (!online) rememberWfsFeatureValues(layer.vector_layer_id, fromDevice)
  }, [online, fromDevice, layer.vector_layer_id])

  // notif cleanup after commit — writing atoms during render is a side
  // effect (and re-ran on every render)
  useEffect(() => {
    removeNotifs()
  }, [removeNotifs, data, shown])

  return (
    <>
      <VectorFeatures
        layer={layer}
        layerPresentation={layerPresentation}
        data={shown}
      />
      <Dialog
        onOpenChange={() => setError(null)}
        open={!!error}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Error fetching data for vector layer</DialogTitle>
            <DialogContent className={styles.dialogContent}>
              <div className={styles.xmlViewer}>
                <XMLViewer
                  xml={error as string}
                  theme={xmlTheme}
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button
                aria-label="close"
                title="close"
                onClick={() => setError(null)}
                icon={<MdClose />}
              />
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}
