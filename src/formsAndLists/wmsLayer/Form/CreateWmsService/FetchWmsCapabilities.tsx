import * as fluentUiReactComponents from '@fluentui/react-components'
const { Button, Spinner } = fluentUiReactComponents
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom, useAtomValue } from 'jotai'

import { useIntl } from 'react-intl'

import { createWmsService } from '../../../../modules/createRows.ts'
import {
  addOperationAtom,
  addNotificationAtom,
  updateNotificationAtom,
  postgrestClientAtom,
  operationsQueueAtom,
  store,
  type AppNotification,
} from '../../../../store.ts'
import { fetchPostgrestToken } from '../../../../modules/fetchPostgrestToken.ts'
import { getWmsCapabilitiesData } from './getWmsCapabilitiesData.ts'
import type WmsLayers from '../../../../models/public/WmsLayers.ts'
import type WmsServices from '../../../../models/public/WmsServices.ts'
import styles from './FetchWmsCapabilities.module.css'

export const FetchWmsCapabilities = ({
  wmsLayer,
  url,
  fetching,
  setFetching,
}: {
  wmsLayer: WmsLayers
  url?: string | null
  fetching?: boolean
  setFetching: (value: boolean) => void
}) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const updateNotification = useSetAtom(updateNotificationAtom)
  const postgrestClient = useAtomValue(postgrestClientAtom)

  const res = useLiveQuery(
    `SELECT count(*) FROM wms_service_layers WHERE wms_service_id = $1`,
    [wmsLayer.wms_service_id],
  )
  const wmsServiceLayersCount = Number(res?.rows?.[0]?.count ?? 0)

  const onFetchCapabilities = async () => {
    const urlTrimmed = url?.trim?.()
    if (!urlTrimmed) return
    // ignore double-clicks while a fetch is running (the button keeps focus)
    if (fetching) return

    let service:
      WmsServices | { wms_service_id: string; url: string } | undefined

    // If wmsLayer has a wms_service_id, use that service directly
    if (wmsLayer.wms_service_id) {
      const resService = await db.query(
        `SELECT * FROM wms_services WHERE wms_service_id = $1`,
        [wmsLayer.wms_service_id],
      )
      service = resService.rows?.[0] as WmsServices | undefined
      if (service) {
        // Reset service metadata to ensure clean refetch
        await db.query(
          `UPDATE wms_services 
           SET version = NULL, 
               image_formats = NULL, 
               image_format = NULL,
               info_formats = NULL,
               info_format = NULL,
               default_crs = NULL
           WHERE wms_service_id = $1`,
          [service.wms_service_id],
        )
        addOperation({
          table: 'wms_services',
          rowIdName: 'wms_service_id',
          rowId: service.wms_service_id,
          operation: 'update',
          draft: {
            version: null,
            image_formats: null,
            image_format: null,
            info_formats: null,
            info_format: null,
            default_crs: null,
          },
          prev: service as unknown as Record<string, unknown>,
        })
        // Remove existing layers - first remove ANY pending operations for this service's layers
        // Get the layer IDs that currently exist
        const layersToDelete = await db.query(
          `SELECT wms_service_layer_id FROM wms_service_layers WHERE wms_service_id = $1`,
          [service.wms_service_id],
        )
        const layerIds = (
          layersToDelete.rows as { wms_service_layer_id: string }[]
        ).map((row) => row.wms_service_layer_id)

        // Remove ALL operations for wms_service_layers that reference this service
        // This includes operations for layers that might not exist anymore
        const operations = store.get(operationsQueueAtom)
        const filteredOperations = operations.filter((op) => {
          if (op.table !== 'wms_service_layers') return true
          // Remove insertMany operations for this table entirely
          if (op.operation === 'insertMany') return false
          // Remove if it references one of the existing layers
          if (layerIds.includes(op.rowId as string)) return false
          // Also remove if the draft references this service
          if (
            (op.draft as Record<string, unknown> | undefined)
              ?.wms_service_id === service?.wms_service_id
          )
            return false
          return true
        })
        const removedCount = operations.length - filteredOperations.length
        console.log(
          `Removed ${removedCount} pending operations for layers of service ${service.wms_service_id}`,
        )
        store.set(operationsQueueAtom, filteredOperations)

        if (postgrestClient) {
          const token = await fetchPostgrestToken()
          const deleteQuery = postgrestClient
            .from('wms_service_layers')
            .delete()
          if (token) deleteQuery.setHeader('Authorization', `Bearer ${token}`)
          const { error: serverDeleteError } = await deleteQuery.eq(
            'wms_service_id',
            service.wms_service_id,
          )

          if (serverDeleteError) {
            console.error(
              'Error deleting layers from server:',
              serverDeleteError,
            )
            throw serverDeleteError
          }
        }

        await db.query(
          `DELETE FROM wms_service_layers WHERE wms_service_id = $1`,
          [service.wms_service_id],
        )
        console.log('Deleted layers from PGlite')
        // Don't add delete operation to queue since we handled server delete directly
      }
    } else {
      // 1. check if wms_service exists for this url — in this project: the
      // services a project starts with have the same url in every project
      const resES = await db.query(
        `SELECT * FROM wms_services WHERE url = $1 AND project_id = $2`,
        [urlTrimmed, wmsLayer.project_id],
      )
      const existingService = resES.rows?.[0] as WmsServices | undefined

      if (existingService) {
        // 2. if so, update it
        service = { ...existingService }
        // and remove its layers - first remove ANY pending operations for this service's layers
        // Get the layer IDs that currently exist
        const layersToDelete = await db.query(
          `SELECT wms_service_layer_id FROM wms_service_layers WHERE wms_service_id = $1`,
          [service.wms_service_id],
        )
        const layerIds = (
          layersToDelete.rows as { wms_service_layer_id: string }[]
        ).map((row) => row.wms_service_layer_id)

        // Remove ALL operations for wms_service_layers that reference this service
        const operations = store.get(operationsQueueAtom)
        const filteredOperations = operations.filter((op) => {
          if (op.table !== 'wms_service_layers') return true
          // Remove insertMany operations for this table entirely
          if (op.operation === 'insertMany') return false
          // Remove if it references one of the existing layers
          if (layerIds.includes(op.rowId as string)) return false
          // Also remove if the draft references this service
          if (
            (op.draft as Record<string, unknown> | undefined)
              ?.wms_service_id === service?.wms_service_id
          )
            return false
          return true
        })
        const removedCount = operations.length - filteredOperations.length
        console.log(
          `Removed ${removedCount} pending operations for layers of service ${service.wms_service_id}`,
        )
        store.set(operationsQueueAtom, filteredOperations)

        if (postgrestClient) {
          const token = await fetchPostgrestToken()
          const deleteQuery = postgrestClient
            .from('wms_service_layers')
            .delete()
          if (token) deleteQuery.setHeader('Authorization', `Bearer ${token}`)
          const { error: serverDeleteError } = await deleteQuery.eq(
            'wms_service_id',
            service.wms_service_id,
          )

          if (serverDeleteError) {
            console.error(
              'Error deleting layers from server:',
              serverDeleteError,
            )
            throw serverDeleteError
          }
        }

        await db.query(
          `DELETE FROM wms_service_layers WHERE wms_service_id = $1`,
          [service.wms_service_id],
        )
        console.log('Deleted layers from PGlite')
        // Don't add delete operation to queue since we handled server delete directly

        // ensure wmsLayer.wms_service_id is set (only if wmsLayer exists)
        if (wmsLayer.wms_layer_id) {
          await db.query(
            `UPDATE wms_layers SET wms_service_id = $1 WHERE wms_layer_id = $2`,
            [service.wms_service_id, wmsLayer.wms_layer_id],
          )
          addOperation({
            table: 'wms_layers',
            rowIdName: 'wms_layer_id',
            rowId: wmsLayer.wms_layer_id,
            operation: 'update',
            draft: { wms_service_id: service.wms_service_id },
          })
        }
      } else {
        // 3. if not, create service, then update that
        const wms_service_id = await createWmsService({
          url: urlTrimmed,
          projectId: wmsLayer.project_id,
        })
        if (wmsLayer.wms_layer_id) {
          try {
            await db.query(
              `UPDATE wms_layers SET wms_service_id = $1 WHERE wms_layer_id = $2`,
              [wms_service_id, wmsLayer.wms_layer_id],
            )
          } catch (error) {
            console.error('FetchCapabilities.onFetchCapabilities 3', error)
          }
          addOperation({
            table: 'wms_layers',
            rowIdName: 'wms_layer_id',
            rowId: wmsLayer.wms_layer_id,
            operation: 'update',
            draft: { wms_service_id },
          })
        }
        service = { wms_service_id, url: urlTrimmed }
      }
    }

    // show loading indicator
    setFetching(true)
    const notificationId = addNotification({
      title: `Loading capabilities for ${urlTrimmed}`,
      intent: 'info',
      paused: true,
    })

    // fetch capabilities
    try {
      await getWmsCapabilitiesData({
        wmsLayer,
        service: service as WmsServices,
      })
    } catch (error) {
      console.error(
        'hello WmsBaseUrl, onBlur, error getting capabilities data:',
        (error as Error)?.message ?? error,
      )
      // surface error to user
      updateNotification({
        id: notificationId as string,
        draft: {
          title: `Error loading capabilities for ${urlTrimmed}`,
          body: ((error as Error)?.message ?? error) as string,
          intent: 'error',
          paused: false,
        },
      })
    }
    setFetching(false)
    updateNotification({
      id: notificationId as string,
      draft: {
        title: `Loaded capabilities for ${urlTrimmed}`,
        intent: 'success',
        paused: false,
        timeout: 500,
      } as Partial<AppNotification>,
    })
  }

  return (
    <Button
      icon={fetching ? <Spinner size="tiny" /> : undefined}
      onClick={onFetchCapabilities}
      className={styles.button}
      disabled={!url}
    >
      {fetching ?
        formatMessage(
          {
            id: 'Eh4FiK',
            defaultMessage: 'Fähigkeiten werden geladen ({count})',
          },
          { count: wmsServiceLayersCount },
        )
      : formatMessage({ id: 'Dg3EhJ', defaultMessage: 'Fähigkeiten laden' })}
    </Button>
  )
}
