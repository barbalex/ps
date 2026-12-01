import { useState } from 'react'
import { useIntl } from 'react-intl'
import { TextField } from '../../components/shared/TextField.tsx'
import { OfflinePolicyFields } from '../../components/shared/OfflinePolicyFields.tsx'
import { FetchWmsCapabilities } from '../wmsLayer/Form/CreateWmsService/FetchWmsCapabilities.tsx'
import type WmsLayers from '../../models/public/WmsLayers.ts'
import type WmsServices from '../../models/public/WmsServices.ts'
import styles from './Form.module.css'

import '../../form.css'
import type { FieldChangeHandler } from '../../components/shared/fieldChange.ts'

export const WmsServiceForm = ({
  onChange,
  validations,
  row,
  autoFocusRef,
}: {
  onChange: FieldChangeHandler
  validations?: Record<string, { state: 'error'; message: string }>
  row: WmsServices | Record<string, never>
  autoFocusRef?: React.Ref<HTMLInputElement>
}) => {
  const { formatMessage } = useIntl()
  const [fetching, setFetching] = useState(false)

  // Create a wmsLayer-like object that the existing FetchWmsCapabilities expects
  const wmsLayerForFetch = {
    wms_layer_id: null, // Not needed for service-only fetch
    wms_service_id: row.wms_service_id,
    project_id: row.project_id,
  }

  return (
    <>
      <TextField
        label="URL"
        name="url"
        value={row.url ?? ''}
        onChange={onChange}
        autoFocus
        ref={autoFocusRef}
        validationState={validations?.url?.state}
        validationMessage={validations?.url?.message}
      />
      <div className={styles.fetchWrapper}>
        <FetchWmsCapabilities
          wmsLayer={wmsLayerForFetch as unknown as WmsLayers}
          url={row.url}
          fetching={fetching}
          setFetching={setFetching}
        />
      </div>
      <TextField
        label={formatMessage({ id: 'Yz9AbC', defaultMessage: 'Version' })}
        name="version"
        value={row.version ?? ''}
        readOnly
      />
      <TextField
        label={formatMessage({ id: 'Rs6TuV', defaultMessage: 'Bildformat' })}
        name="image_format"
        value={row.image_format ?? ''}
        readOnly
      />
      <TextField
        label={formatMessage({ id: 'Za0BcD', defaultMessage: 'Info-Format' })}
        name="info_format"
        value={row.info_format ?? ''}
        readOnly
      />
      <TextField
        label={formatMessage({ id: 'Ab1CdE', defaultMessage: 'Standard-KBS' })}
        name="default_crs"
        value={row.default_crs ?? ''}
        readOnly
      />
      {/* offline maps: what the project declares its provider allows */}
      <OfflinePolicyFields
        onChange={onChange}
        row={row}
      />
    </>
  )
}
