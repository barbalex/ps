import { useQuery } from '@tanstack/react-query'
import { Button } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { Label } from '../../../components/shared/Label.tsx'
import { Loading } from '../../../components/shared/Loading.tsx'
import {
  loadMarkerCatalog,
  markerSymbol,
} from '../../../modules/markerSymbols.ts'
import type { FieldChangeHandler } from '../../../components/shared/fieldChange.ts'
import { MarkerSymbol } from './Symbol.tsx'
import styles from './index.module.css'

interface Props {
  onChange: FieldChangeHandler
  value: string | undefined
}

export const MarkerSymbolPicker = ({ onChange, value }: Props) => {
  const { formatMessage } = useIntl()
  const catalog = useQuery({
    queryKey: ['marker-symbol-catalog'],
    queryFn: loadMarkerCatalog,
    staleTime: Infinity,
    networkMode: 'always',
    refetchOnReconnect: true,
    retry: false,
  })

  // TODO: use fluent ui Label?
  return (
    <>
      <Label label="Symbol" />
      <div className={styles.symbolContainer}>
        {catalog.isPending && <Loading />}
        {catalog.isError && (
          <div role="alert">
            <p>
              {formatMessage({
                id: 'markerCatalogUnavailable',
                defaultMessage:
                  'Die Symbolauswahl konnte nicht geladen werden. Öffne sie einmal mit Internetverbindung, um sie offline zu nutzen.',
              })}
            </p>
            <Button onClick={() => void catalog.refetch()}>
              {formatMessage({
                id: 'markerCatalogRetry',
                defaultMessage: 'Erneut versuchen',
              })}
            </Button>
          </div>
        )}
        {catalog.data?.map((key) => {
          const Component = markerSymbol(key)!
          return (
            <MarkerSymbol
              key={key}
              Component={Component}
              name={key}
              onChange={onChange}
              active={value === key}
            />
          )
        })}
      </div>
    </>
  )
}
