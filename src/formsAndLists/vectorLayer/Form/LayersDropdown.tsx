import { useState } from 'react'
import type { FieldProps } from '@fluentui/react-components'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { addOperationAtom } from '../../../store.ts'
import { ServiceLayerPicker } from '../../../components/shared/ServiceLayerPicker.tsx'
import { ServiceLayersNotLoaded } from '../../../components/shared/ServiceLayersNotLoaded.tsx'
import { FetchWfsCapabilities } from './FetchWfsCapabilities.tsx'
import { clearVectorLayerDisplaysByValue } from './upsertVectorLayerDisplaysForVectorLayer.ts'
import type VectorLayers from '../../../models/public/VectorLayers.ts'

export const LayersDropdown = ({
  vectorLayer,
  validationMessage,
}: {
  vectorLayer: VectorLayers
  validationMessage?: FieldProps['validationMessage']
}) => {
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const { formatMessage } = useIntl()

  const res = useLiveQuery(
    `
    SELECT
      wfs_service_layer_id,
      name,
      label
    FROM wfs_service_layers
    WHERE wfs_service_id = $1
    ORDER BY label`,
    [vectorLayer.wfs_service_id],
  )
  const options = ((res?.rows ?? []) as { name: string; label: string }[]).map(
    ({ name, label }) => ({
      value: name,
      label,
    }),
  )

  // capabilities are fetched when the user asks for them: a service without
  // layers on this device offers the button (ServiceLayersNotLoaded)
  const serviceRes = useLiveQuery<{ url: string | null }>(
    `SELECT url FROM wfs_services WHERE wfs_service_id = $1`,
    [vectorLayer.wfs_service_id],
  )
  const serviceUrl = serviceRes?.rows?.[0]?.url ?? null
  const [fetching, setFetching] = useState(false)

  const onSelect = async (
    optionValue: string | null,
    optionText: string | null,
  ) => {
    // choosing the same layer again changes nothing
    if (optionValue === vectorLayer.wfs_service_layer_name) return
    // the fields and the displays by field values belong to the previous
    // layer: the fields are read anew, the displays of its values are gone
    await db.query(
      `UPDATE vector_layers SET wfs_service_layer_name = $1, name = $2, label_de = $3, properties = NULL, display_by_property = NULL WHERE vector_layer_id = $4`,
      [optionValue, optionValue, optionText, vectorLayer.vector_layer_id],
    )
    addOperation({
      table: 'vector_layers',
      rowIdName: 'vector_layer_id',
      rowId: vectorLayer.vector_layer_id,
      operation: 'update',
      draft: {
        wfs_service_layer_name: optionValue,
        name: optionValue,
        label_de: optionText,
        properties: null,
        display_by_property: null,
      },
      prev: { ...vectorLayer },
    })
    clearVectorLayerDisplaysByValue(vectorLayer.vector_layer_id)
  }

  const layerLabel = formatMessage({ id: 'JY1Jke', defaultMessage: 'Ebene' })
  const labelWithCount =
    options?.length ? `${layerLabel} (${options.length})` : layerLabel

  return (
    <>
      <ServiceLayerPicker
        name="wfs_service_layer_name"
        label={labelWithCount}
        options={options}
        value={vectorLayer.wfs_service_layer_name ?? null}
        onChange={onSelect}
        // nothing to choose from yet is no missing choice
        validationMessage={options.length ? validationMessage : undefined}
      />
      {!options.length && serviceUrl && (
        <ServiceLayersNotLoaded>
          <FetchWfsCapabilities
            vectorLayer={vectorLayer}
            url={serviceUrl}
            fetching={fetching}
            setFetching={setFetching}
          />
        </ServiceLayersNotLoaded>
      )}
    </>
  )
}
