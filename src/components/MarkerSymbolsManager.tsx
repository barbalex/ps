import { useEffect } from 'react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useQuery } from '@tanstack/react-query'
import { loadMarkerSymbols } from '../modules/markerSymbols.ts'
import { addNotificationAtom } from '../store.ts'

export const MarkerSymbolsManager = () => {
  const notify = useSetAtom(addNotificationAtom)
  const { formatMessage } = useIntl()
  const result = useLiveQuery<{ marker_symbol: string }>(`
    SELECT DISTINCT marker_symbol FROM vector_layer_displays
    WHERE marker_symbol IS NOT NULL AND marker_type IS DISTINCT FROM 'circle'
    ORDER BY marker_symbol
  `)
  const names = result?.rows.map((row) => row.marker_symbol) ?? []
  const { error } = useQuery({
    queryKey: ['synced-marker-symbols', names],
    queryFn: () => loadMarkerSymbols(names),
    enabled: names.length > 0,
    networkMode: 'always',
    refetchOnReconnect: true,
    staleTime: Infinity,
  })
  useEffect(() => {
    if (!error) return
    notify({
      intent: 'warning',
      title: formatMessage({
        id: 'markerSymbolsNotReady',
        defaultMessage: 'Nicht alle Kartensymbole sind offline verfügbar.',
      }),
      body: error.message,
    })
  }, [error, notify, formatMessage])
  return null
}
