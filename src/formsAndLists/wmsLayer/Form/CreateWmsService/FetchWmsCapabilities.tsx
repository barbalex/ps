import * as fluentUiReactComponents from '@fluentui/react-components'
const { Button, Spinner } = fluentUiReactComponents
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { createWmsService } from '../../../../modules/createRows.ts'
import {
  addOperationAtom,
  addNotificationAtom,
  updateNotificationAtom,
} from '../../../../store.ts'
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

  const res = useLiveQuery(
    `SELECT count(*) FROM wms_service_layers WHERE wms_service_id = $1`,
    [wmsLayer.wms_service_id],
  )
  const wmsServiceLayersCount = Number(res?.rows?.[0]?.count ?? 0)

  const onFetchCapabilities = async () => {
    const urlTrimmed = url?.trim()
    if (!urlTrimmed || fetching) return
    setFetching(true)
    const notificationId = addNotification({
      title: `Loading capabilities for ${urlTrimmed}`,
      intent: 'info',
      paused: true,
    })
    try {
      let serviceId = wmsLayer.wms_service_id
      if (!serviceId) {
        const existing = await db.query<Pick<WmsServices, 'wms_service_id'>>(
          `SELECT wms_service_id FROM wms_services WHERE url = $1 AND project_id = $2`,
          [urlTrimmed, wmsLayer.project_id],
        )
        serviceId =
          existing.rows[0]?.wms_service_id ??
          (await createWmsService({
            url: urlTrimmed,
            projectId: wmsLayer.project_id,
          }))
        if (wmsLayer.wms_layer_id) {
          await db.query(
            `UPDATE wms_layers SET wms_service_id = $1 WHERE wms_layer_id = $2`,
            [serviceId, wmsLayer.wms_layer_id],
          )
          addOperation({
            table: 'wms_layers',
            rowIdName: 'wms_layer_id',
            rowId: wmsLayer.wms_layer_id,
            operation: 'update',
            draft: { wms_service_id: serviceId },
          })
        }
      }
      const { rows } = await db.query<WmsServices>(
        `SELECT * FROM wms_services WHERE wms_service_id = $1`,
        [serviceId],
      )
      const service = rows[0]
      if (!service) throw new Error(`WMS service not found: ${urlTrimmed}`)
      // The loader replaces this service's rows after receiving capabilities.
      // Leave the cached layers and the sync queue alone while requesting them.
      await getWmsCapabilitiesData({ wmsLayer, service })
      updateNotification({
        id: notificationId as string,
        draft: {
          title: `Loaded capabilities for ${urlTrimmed}`,
          intent: 'success',
          paused: false,
        },
      })
    } catch (error) {
      updateNotification({
        id: notificationId as string,
        draft: {
          title: `Error loading capabilities for ${urlTrimmed}`,
          body: error instanceof Error ? error.message : String(error),
          intent: 'error',
          paused: false,
        },
      })
    } finally {
      setFetching(false)
    }
  }

  return (
    <Button
      icon={fetching ? <Spinner size="tiny" /> : undefined}
      onClick={onFetchCapabilities}
      className={styles.button}
      disabled={!url || fetching}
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
