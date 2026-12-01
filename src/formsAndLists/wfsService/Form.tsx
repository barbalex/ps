import { useState } from 'react'
import { useIntl } from 'react-intl'
import { TextField } from '../../components/shared/TextField.tsx'
import { OfflinePolicyFields } from '../../components/shared/OfflinePolicyFields.tsx'
import { FetchWfsCapabilities } from '../vectorLayer/Form/FetchWfsCapabilities.tsx'
import type VectorLayers from '../../models/public/VectorLayers.ts'
import type WfsServices from '../../models/public/WfsServices.ts'
import styles from './Form.module.css'

import '../../form.css'
import type { FieldChangeHandler } from '../../components/shared/fieldChange.ts'

export const WfsServiceForm = ({
  onChange,
  validations,
  row,
  autoFocusRef,
}: {
  onChange: FieldChangeHandler
  validations?: Record<string, { state: 'error'; message: string }>
  row: WfsServices | Record<string, never>
  autoFocusRef?: React.Ref<HTMLInputElement>
}) => {
  const [fetching, setFetching] = useState(false)
  const { formatMessage } = useIntl()

  // Create a vectorLayer-like object that the existing FetchWfsCapabilities expects
  const vectorLayerForFetch = {
    vector_layer_id: null, // Not needed for service-only fetch
    wfs_service_id: row.wfs_service_id,
    project_id: row.project_id,
  }

  return (
    <>
      <TextField
        label={formatMessage({ id: 'Yb8ZcE', defaultMessage: 'URL' })}
        name="url"
        value={row.url ?? ''}
        onChange={onChange}
        autoFocus
        ref={autoFocusRef}
        validationState={validations?.url?.state}
        validationMessage={validations?.url?.message}
      />
      <div className={styles.fetchWrapper}>
        <FetchWfsCapabilities
          vectorLayer={vectorLayerForFetch as unknown as VectorLayers}
          url={row.url ?? ''}
          fetching={fetching}
          setFetching={setFetching}
        />
      </div>
      <TextField
        label={formatMessage({ id: 'Yz9AbC', defaultMessage: 'Version' })}
        name="version"
        value={row.version ?? ''}
        readOnly
        tabIndex={-1}
      />
      <TextField
        label={formatMessage({ id: 'Za0BcD', defaultMessage: 'Info-Format' })}
        name="info_format"
        value={row.info_format ?? ''}
        readOnly
        tabIndex={-1}
      />
      <TextField
        label={formatMessage({ id: 'Ab1CdE', defaultMessage: 'Standard-KBS' })}
        name="default_crs"
        value={row.default_crs ?? ''}
        readOnly
        tabIndex={-1}
      />
      {/* offline maps: what the project declares its provider allows */}
      <OfflinePolicyFields
        onChange={onChange}
        row={row}
        vector
      />
    </>
  )
}
