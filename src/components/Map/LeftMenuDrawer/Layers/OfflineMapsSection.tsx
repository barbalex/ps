// The drawer's "Offline-Karten" section: what is downloaded, and the way into
// the download view.
import { useIntl } from 'react-intl'
import { useParams } from '@tanstack/react-router'
import { useAtomValue } from 'jotai'

import { offlineMapRegionsAtom } from '../../../../store.ts'
import { formatBytes } from '../OfflineMaps/format.ts'
import { useOpenOfflineMaps } from '../OfflineMaps/useOpenOfflineMaps.ts'
import layerStyles from '../index.module.css'
import styles from './index.module.css'

export const OfflineMapsSection = () => {
  const intl = useIntl()
  const { projectId } = useParams({ strict: false })
  const regions = useAtomValue(offlineMapRegionsAtom).filter(
    (region) => region.project_id === projectId,
  )
  const open = useOpenOfflineMaps()

  if (!projectId) return null
  const bytes = regions.reduce((sum, region) => sum + region.bytes, 0)

  return (
    <section>
      <h2 className={layerStyles.title}>
        {intl.formatMessage({
          id: 'offlineMapsSectionTitle',
          defaultMessage: 'Offline-Karten',
        })}
      </h2>
      <div className={styles.list}>
        {regions.length > 0 && (
          <button
            type="button"
            className={styles.row}
            onClick={() => open('downloaded')}
          >
            {intl.formatMessage(
              {
                id: 'offlineMapsSectionCount',
                defaultMessage: '{count} Karten · {size}',
              },
              { count: regions.length, size: formatBytes(intl, bytes) },
            )}
          </button>
        )}
        <button
          type="button"
          className={styles.row}
          onClick={() => open('download')}
        >
          {intl.formatMessage({
            id: 'offlineMapsDownloadArea',
            defaultMessage: 'Kartenbereich herunterladen',
          })}
        </button>
      </div>
    </section>
  )
}
