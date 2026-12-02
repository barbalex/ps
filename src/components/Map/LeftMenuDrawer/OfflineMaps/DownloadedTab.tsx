// The "Heruntergeladen" tab of the offline maps view: every downloaded area
// of the project with size, age, the level of each layer, and what to do with
// it — show it, refresh it, continue or remove it (offline-maps-proposal.md,
// "UI").
import { useEffect, useState } from 'react'
import { useIntl } from 'react-intl'
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  ProgressBar,
} from '@fluentui/react-components'
import { BiRefresh, BiShow, BiTrash } from 'react-icons/bi'
import { useAtomValue } from 'jotai'

import {
  mapBoundsAtom,
  offlineMapRegionsAtom,
  onlineAtom,
  store,
} from '../../../../store.ts'
import {
  isRunning,
  refreshRegion,
  removeRegion,
  resumeRegion,
} from '../../../../modules/offlineMaps/actions.ts'
import type { LayerPlan } from '../../../../modules/offlineMaps/estimate.ts'
import { changedLayersOf } from '../../../../modules/offlineMaps/plan.ts'
import { sourceKeyOfTemplate } from '../../../../modules/offlineMaps/tileKeys.ts'
import type { OfflineMapRegion } from '../../../../modules/offlineMaps/types.ts'
import {
  backgroundLayerIds,
  backgroundLayers,
  isBackgroundLayerId,
  type BackgroundLayer,
} from '../../layers/backgroundLayers.ts'
import { usePickBackground } from '../Layers/Background/usePickBackground.ts'
import { formatAge, formatBytes, formatCount } from './format.ts'
import styles from './OfflineMaps.module.css'

type Props = {
  projectId: string
  // the layers as they are configured today: an area whose layer changed
  // since its download says so
  plans: LayerPlan[]
}

type Storage = { usage: number; quota: number }

// the source keys of a built-in background: its source's, and its cover's
const sourceKeysOf = (background: BackgroundLayer) => [
  sourceKeyOfTemplate(background.url),
  ...(background.cover ?
    [sourceKeyOfTemplate(background.cover.template)]
  : []),
]

// the built-in background a region layer came from, if any — its source
// outside Switzerland or swisstopo's cover over it
const builtInIdOf = (sourceKey: string) =>
  backgroundLayerIds.find((id) =>
    sourceKeysOf(backgroundLayers[id]).includes(sourceKey),
  )

const percentOf = (region: OfflineMapRegion) =>
  region.total ?
    Math.min(
      100,
      Math.round((100 * (region.done + region.failed)) / region.total),
    )
  : 0

export const DownloadedTab = ({ projectId, plans }: Props) => {
  const intl = useIntl()
  const regions = useAtomValue(offlineMapRegionsAtom).filter(
    (region) => region.project_id === projectId,
  )
  const isOnline = useAtomValue(onlineAtom)
  const { currentId, pick } = usePickBackground()
  const [confirmRemove, setConfirmRemove] = useState<OfflineMapRegion | null>(
    null,
  )
  const [pendingShow, setPendingShow] = useState<{
    region: OfflineMapRegion
    backgroundId: string
  } | null>(null)
  const [storage, setStorage] = useState<Storage | null>(null)
  const now = Date.now()

  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((estimate) => {
        if (estimate) {
          setStorage({ usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 })
        }
      })
      .catch(() => undefined)
  }, [regions])

  // fits the map to the area; when the current background has no downloaded
  // tiles there but the area has another, asks before switching
  const show = (region: OfflineMapRegion) => {
    store.set(mapBoundsAtom, [
      [region.bounds.swLat, region.bounds.swLng],
      [region.bounds.neLat, region.bounds.neLng],
    ])
    const current =
      currentId && isBackgroundLayerId(currentId) ?
        backgroundLayers[currentId]
      : undefined
    const hasCurrent =
      current &&
      region.layers.some((layer) =>
        sourceKeysOf(current).includes(layer.sourceKey),
      )
    if (hasCurrent) return
    const other = region.layers
      .map((layer) => builtInIdOf(layer.sourceKey))
      .find((id) => id !== undefined)
    if (other) setPendingShow({ region, backgroundId: other })
  }

  const statusOf = (region: OfflineMapRegion) => {
    const running = isRunning(region.offline_map_id)
    // a layer configured anew since the download: its stored tiles are the
    // picture of another configuration. Refreshing downloads it anew
    if (!running && changedLayersOf(region, plans).length) {
      return intl.formatMessage({
        id: 'offlineMapsLayerChanged',
        defaultMessage: 'Ebene geändert – aktualisieren',
      })
    }
    switch (region.status) {
      case 'downloading':
        return running ?
            `${formatCount(intl, region.done)} / ${formatCount(intl, region.total)}`
          : intl.formatMessage({
              id: 'offlineMapsInterrupted',
              defaultMessage: 'unterbrochen',
            })
      case 'ready':
        return formatAge(
          intl,
          region.last_refreshed_at ?? region.created_at,
          now,
        )
      case 'incomplete':
        // what nobody counted is not among the missing: the word alone
        return region.failed === 0 ?
            intl.formatMessage({
              id: 'offlineMapsIncompleteShort',
              defaultMessage: 'unvollständig',
            })
          : intl.formatMessage(
              {
                id:
                  region.layers.some((layer) => layer.kind === 'wfs') ?
                    'offlineMapsMissingParts'
                  : 'offlineMapsMissingTiles',
                defaultMessage: '{failed} Kacheln fehlen',
              },
              { failed: formatCount(intl, region.failed) },
            )
      case 'expired':
        return intl.formatMessage({
          id: 'offlineMapsExpired',
          defaultMessage: 'abgelaufen',
        })
    }
  }

  const totalBytes = regions.reduce((sum, region) => sum + region.bytes, 0)

  return (
    <div className={styles.tab}>
      {regions.length === 0 && (
        <p className={styles.hint}>
          {intl.formatMessage({
            id: 'offlineMapsNoneDownloaded',
            defaultMessage: 'Noch kein Kartenausschnitt heruntergeladen.',
          })}
        </p>
      )}
      {regions.map((region) => {
        const running = isRunning(region.offline_map_id)
        const interrupted = region.status === 'downloading' && !running
        const canContinue = region.status === 'incomplete' || interrupted
        return (
          <div
            key={region.offline_map_id}
            className={styles.region}
          >
            <div className={styles.regionHead}>
              <span className={styles.regionName}>{region.name}</span>
              <span className={styles.regionMeta}>
                {formatBytes(intl, region.bytes)} · {statusOf(region)}
              </span>
            </div>
            {region.layers.length > 0 && (
              <div className={styles.chips}>
                {region.layers.map((layer) => (
                  <span
                    key={layer.sourceKey + layer.level}
                    className={styles.chip}
                  >
                    {layer.label} ·{' '}
                    {layer.kind === 'wfs' ?
                      layer.features == null ?
                        intl.formatMessage({
                          id: 'offlineMapsFeaturesCounting',
                          defaultMessage: 'Objekte werden gezählt',
                        })
                      : intl.formatMessage(
                          {
                            id: 'offlineMapsFeaturesShort',
                            defaultMessage: '{count} Objekte',
                          },
                          { count: formatCount(intl, layer.features) },
                        )

                    : intl.formatMessage(
                        {
                          id: 'offlineMapsLevelShort',
                          defaultMessage: 'Stufe {level}',
                        },
                        { level: layer.level },
                      )
                    }
                  </span>
                ))}
              </div>
            )}
            {region.status === 'downloading' && running && (
              <ProgressBar
                value={percentOf(region) / 100}
                className={styles.progress}
              />
            )}
            <div className={styles.regionActions}>
              {region.layers.length > 0 && (
                <Button
                  size="small"
                  icon={<BiShow />}
                  onClick={() => show(region)}
                >
                  {intl.formatMessage({
                    id: 'offlineMapsShow',
                    defaultMessage: 'Anzeigen',
                  })}
                </Button>
              )}
              {canContinue ?
                <Button
                  size="small"
                  disabled={!isOnline}
                  onClick={() => void resumeRegion(region.offline_map_id)}
                >
                  {intl.formatMessage({
                    id: 'offlineMapsContinue',
                    defaultMessage: 'Fortsetzen',
                  })}
                </Button>
              : <Button
                  size="small"
                  icon={<BiRefresh />}
                  disabled={!isOnline || running}
                  title={
                    !isOnline ?
                      intl.formatMessage({
                        id: 'offlineMapsRefreshNeedsOnline',
                        defaultMessage:
                          'Aktualisieren geht nur mit Verbindung.',
                      })
                    : undefined
                  }
                  onClick={() =>
                    void refreshRegion(region.offline_map_id, plans)
                  }
                >
                  {intl.formatMessage({
                    id: 'offlineMapsRefresh',
                    defaultMessage: 'Aktualisieren',
                  })}
                </Button>
              }
              <Button
                size="small"
                icon={<BiTrash />}
                disabled={running}
                onClick={() => setConfirmRemove(region)}
              >
                {intl.formatMessage({
                  id: 'offlineMapsRemove',
                  defaultMessage: 'Entfernen',
                })}
              </Button>
            </div>
          </div>
        )
      })}
      {regions.length > 0 && (
        <p className={styles.summary}>
          {intl.formatMessage(
            {
              id: 'offlineMapsTotalSize',
              defaultMessage: '{count} Karten · {size}',
            },
            { count: regions.length, size: formatBytes(intl, totalBytes) },
          )}
        </p>
      )}
      {storage && (
        <p className={styles.hint}>
          {intl.formatMessage(
            {
              id: 'offlineMapsStorageUsage',
              defaultMessage:
                'Speicherplatz der App auf diesem Gerät: {usage} von {quota}',
            },
            {
              usage: formatBytes(intl, storage.usage),
              quota: formatBytes(intl, storage.quota),
            },
          )}
        </p>
      )}

      <Dialog
        open={confirmRemove !== null}
        onOpenChange={(_event, data) => !data.open && setConfirmRemove(null)}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {intl.formatMessage(
                {
                  id: 'offlineMapsRemoveTitle',
                  defaultMessage: '«{name}» entfernen?',
                },
                { name: confirmRemove?.name ?? '' },
              )}
            </DialogTitle>
            <DialogContent>
              {intl.formatMessage({
                id: 'offlineMapsRemoveBody',
                defaultMessage:
                  'Die heruntergeladenen Kacheln werden von diesem Gerät gelöscht. Ohne Verbindung sind sie dann nicht mehr verfügbar.',
              })}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => setConfirmRemove(null)}
              >
                {intl.formatMessage({
                  id: 'offlineMapsCancel',
                  defaultMessage: 'Abbrechen',
                })}
              </Button>
              <Button
                appearance="primary"
                onClick={() => {
                  if (confirmRemove)
                    void removeRegion(confirmRemove.offline_map_id)
                  setConfirmRemove(null)
                }}
              >
                {intl.formatMessage({
                  id: 'offlineMapsRemoveNow',
                  defaultMessage: 'Entfernen',
                })}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={pendingShow !== null}
        onOpenChange={(_event, data) => !data.open && setPendingShow(null)}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {intl.formatMessage({
                id: 'offlineMapsSwitchBackgroundTitle',
                defaultMessage: 'Hintergrundkarte einschalten?',
              })}
            </DialogTitle>
            <DialogContent>
              {intl.formatMessage(
                {
                  id: 'offlineMapsSwitchBackgroundBody',
                  defaultMessage:
                    'Die aktuelle Hintergrundkarte hat in diesem Ausschnitt keine heruntergeladenen Kacheln. «{layer}» einschalten?',
                },
                {
                  layer:
                    pendingShow?.region.layers.find(
                      (layer) =>
                        builtInIdOf(layer.sourceKey) ===
                        pendingShow?.backgroundId,
                    )?.label ?? '',
                },
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => setPendingShow(null)}
              >
                {intl.formatMessage({
                  id: 'offlineMapsCancel',
                  defaultMessage: 'Abbrechen',
                })}
              </Button>
              <Button
                appearance="primary"
                onClick={() => {
                  if (pendingShow) pick(pendingShow.backgroundId)
                  setPendingShow(null)
                }}
              >
                {intl.formatMessage({
                  id: 'offlineMapsYes',
                  defaultMessage: 'Ja',
                })}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  )
}
