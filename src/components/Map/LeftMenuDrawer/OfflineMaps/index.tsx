// The offline maps view: a tab of the layer drawer. The map stays and picks
// the area; here are the layers with their levels and numbers, the budgets,
// the downloaded areas, and the switch that keeps the map off the network
// (offline-maps-proposal.md, "UI").
import { useIntl } from 'react-intl'
import { Switch, Tab, TabList } from '@fluentui/react-components'
import type { SelectTabData, SelectTabEvent } from '@fluentui/react-components'
import { useAtom, useAtomValue } from 'jotai'
import { useParams } from '@tanstack/react-router'

import { ErrorBoundary } from '../../../shared/ErrorBoundary.tsx'
import {
  effectiveMapConnectivityAtom,
  offlineMapsOnlyAtom,
  offlineMapsTabAtom,
  type OfflineMapsTab,
} from '../../../../store.ts'
import { useUrlLayers } from '../../../../modules/useUrlLayers.ts'
import { canonicalBackgroundId } from '../../layers/backgroundLayers.ts'
import { DownloadedTab } from './DownloadedTab.tsx'
import { DownloadTab } from './DownloadTab.tsx'
import { useLayerPlans } from './useLayerPlans.ts'
import styles from './OfflineMaps.module.css'

export const OfflineMaps = () => {
  const intl = useIntl()
  const { projectId } = useParams({ strict: false })
  const [tab, setTab] = useAtom(offlineMapsTabAtom)
  const [onlyDevice, setOnlyDevice] = useAtom(offlineMapsOnlyAtom)
  const connectivity = useAtomValue(effectiveMapConnectivityAtom)
  const { builtIn, project, wfs } = useLayerPlans(projectId)
  const { layers } = useUrlLayers()

  // what a download may take: a layer whose policy allows it — or a
  // background whose cover over Switzerland does, whatever its source outside
  // allows (OpenStreetMap's never does)
  const allowed = [...builtIn, ...project, ...wfs].filter(
    (plan) =>
      plan.resolved.policy.allowed ||
      plan.cover?.resolved.policy.allowed === true,
  )
  // the layers active on the map: the render list — the background's id and
  // the presentations — and the project's tile, WMS and WFS layers behind them
  const activeIds = [
    ...layers.map(canonicalBackgroundId),
    ...[...project, ...wfs]
      .filter(
        (plan) =>
          plan.presentationId !== null && layers.includes(plan.presentationId),
      )
      .map((plan) => plan.id),
  ]

  const onTabSelect = (_event: SelectTabEvent, data: SelectTabData) =>
    setTab(data.value as OfflineMapsTab)

  const connectivityText =
    onlyDevice ?
      intl.formatMessage({
        id: 'offlineMapsOnlyDevice',
        defaultMessage: 'Karten nur vom Gerät geladen',
      })
    : connectivity === 'offline' ?
      intl.formatMessage({
        id: 'offlineMapsOffline',
        defaultMessage: 'Offline',
      })
    : connectivity === 'unstable' ?
      intl.formatMessage({
        id: 'offlineMapsUnstable',
        defaultMessage: 'Verbindung instabil',
      })
    : null

  return (
    <ErrorBoundary>
      <div className={styles.container}>
        <div className={styles.switchRow}>
          <Switch
            checked={onlyDevice}
            onChange={(_event, data) => setOnlyDevice(data.checked)}
            label={intl.formatMessage({
              id: 'offlineMapsOnlyDeviceSwitch',
              defaultMessage: 'Karten nur vom Gerät laden',
            })}
          />
        </div>
        {connectivityText && (
          <p
            className={`${styles.connectivity} ${connectivity === 'online' ? '' : styles.bad}`}
          >
            {connectivityText}
          </p>
        )}
        <TabList
          selectedValue={tab}
          onTabSelect={onTabSelect}
          className={styles.tabList}
        >
          <Tab value="download">
            {intl.formatMessage({
              id: 'offlineMapsTabDownload',
              defaultMessage: 'Herunterladen',
            })}
          </Tab>
          <Tab value="downloaded">
            {intl.formatMessage({
              id: 'offlineMapsTabDownloaded',
              defaultMessage: 'Heruntergeladen',
            })}
          </Tab>
        </TabList>
        {!projectId ?
          <p className={styles.hint}>
            {intl.formatMessage({
              id: 'mapChooseProjectForLayers',
              defaultMessage: 'Projekt wählen, um diese Ebenen zu sehen.',
            })}
          </p>
        : tab === 'download' ?
          <DownloadTab
            projectId={projectId}
            plans={allowed}
            activeIds={activeIds}
          />
        : <DownloadedTab
            projectId={projectId}
            plans={[...builtIn, ...project, ...wfs]}
          />
        }
      </div>
    </ErrorBoundary>
  )
}
