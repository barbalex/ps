import { useState } from 'react'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'

import { useSetAtom } from 'jotai'

import { setShortTermOnlineFromFetchError } from '../../../modules/setShortTermOnlineFromFetchError.ts'
import { addOperationAtom } from '../../../store.ts'
import { ServiceLayerPicker } from '../../../components/shared/ServiceLayerPicker.tsx'
import { ServiceLayersNotLoaded } from '../../../components/shared/ServiceLayersNotLoaded.tsx'
import { FetchWmsCapabilities } from './CreateWmsService/FetchWmsCapabilities.tsx'

import type WmsServiceLayers from '../../../models/public/WmsServiceLayers.ts'
import type WmsLayers from '../../../models/public/WmsLayers.ts'

type Props = {
  wmsLayer: WmsLayers
  validationMessage?: string
}

type ResData = Pick<
  WmsServiceLayers,
  'wms_service_layer_id' | 'name' | 'label' | 'legend_url'
>[]

export const LayersDropdown = ({ wmsLayer, validationMessage }: Props) => {
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const { formatMessage } = useIntl()
  const layerLabel = formatMessage({ id: 'Fe4GhI', defaultMessage: 'Ebene' })

  // capabilities are fetched when the user asks for them: a service without
  // layers on this device offers the button (ServiceLayersNotLoaded)
  const serviceRes = useLiveQuery<{ url: string | null }>(
    `SELECT url FROM wms_services WHERE wms_service_id = $1`,
    [wmsLayer.wms_service_id],
  )
  const serviceUrl = serviceRes?.rows?.[0]?.url ?? null
  const [fetching, setFetching] = useState(false)

  const res = useLiveQuery(
    `
    SELECT 
      wms_service_layer_id, 
      name, 
      label 
    FROM 
      wms_service_layers 
    WHERE 
      wms_service_id = $1 
    ORDER BY 
      label`,
    [wmsLayer.wms_service_id],
  )
  const wmsServiceLayers = (res?.rows ?? []) as ResData

  const options = wmsServiceLayers.map(({ name, label }) => ({
    value: name ?? '',
    label,
  }))

  const onSelect = async (
    optionValue: string | null,
    optionText: string | null,
  ) => {
    try {
      db.query(
        `UPDATE wms_layers SET wms_service_layer_name = $1, label = $2 WHERE wms_layer_id = $3`,
        [optionValue ?? null, optionText ?? null, wmsLayer.wms_layer_id],
      )
    } catch (error) {
      console.log('LayersDropdown.onSelect, error updating wms layer:', error)
    }
    addOperation({
      table: 'wms_layers',
      rowIdName: 'wms_layer_id',
      rowId: wmsLayer.wms_layer_id,
      operation: 'update',
      draft: {
        wms_service_layer_name: optionValue,
        label: optionText,
      },
      prev: { ...wmsLayer },
    })
    // return if no value was chosen
    if (!optionValue) {
      return
    }

    const wmsServiceLayer = wmsServiceLayers.find((l) => l.name === optionValue)
    if (!wmsServiceLayer) {
      return console.error(
        `LayersDropdown.onSelect, wmsServiceLayer not found for layer '${optionText}'`,
      )
    }

    // get the legend image
    if (!wmsServiceLayer.legend_url) {
      return console.warn(
        `LayersDropdown.onSelect, no legend_url for layer '${optionText}', so not fetching the legend image`,
      )
    }
    let res: Response
    try {
      res = await fetch(wmsServiceLayer.legend_url)
    } catch (error) {
      setShortTermOnlineFromFetchError(error)
      console.error(
        `hello error fetching legend for layer '${optionText}':`,
        error,
      )
      return false
    }
    if (!res.ok) {
      console.error(
        `hello error fetching legend for layer '${optionText}': ${res.status} ${res.statusText}`,
      )
      return false
    }
    // it seems a byte array is needed to store the image in the database
    // create an array buffer
    const arrayBuffer = await res.arrayBuffer()
    // convert to byte array
    const byteArray = new Uint8Array(arrayBuffer)
    // TODO: show using base64: https://stackoverflow.com/a/20756091/712005
    // 3. store wms_service_layers.legend_image and legend_url
    if (byteArray.length) {
      try {
        await db.query(
          `UPDATE wms_service_layers SET legend_image = $1 WHERE wms_service_layer_id = $2`,
          [byteArray, wmsServiceLayer.wms_service_layer_id],
        )
      } catch (error) {
        console.log('LayersDropdown.onOptionSelect, error:', error)
      }
      addOperation({
        table: 'wms_service_layers',
        rowIdName: 'wms_service_layer_id',
        rowId: wmsServiceLayer.wms_service_layer_id,
        operation: 'update',
        draft: {
          legend_image: byteArray,
        },
        prev: { ...wmsServiceLayer },
      })
    }
  }

  const labelWithCount =
    options?.length ? `${layerLabel} (${options.length})` : layerLabel

  return (
    <>
      <ServiceLayerPicker
        name="wms_service_layer_name"
        label={labelWithCount}
        options={options}
        value={wmsLayer.wms_service_layer_name ?? null}
        onChange={onSelect}
        // nothing to choose from yet is no missing choice
        validationMessage={options.length ? validationMessage : undefined}
      />
      {!options.length && serviceUrl && (
        <ServiceLayersNotLoaded>
          <FetchWmsCapabilities
            wmsLayer={wmsLayer}
            url={serviceUrl}
            fetching={fetching}
            setFetching={setFetching}
          />
        </ServiceLayersNotLoaded>
      )}
    </>
  )
}
