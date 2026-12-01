// The fields a project fills in for a provider it added — a tile layer, a
// WMS or a WFS service: whether its tiles may be downloaded for offline maps,
// how long they may stay, and where a paid provider is capped. The project
// answers for the provider's terms (offline-maps-proposal.md, D6).
import { useIntl } from 'react-intl'

import { SwitchField } from './SwitchField.tsx'
import { TextField } from './TextField.tsx'
import type { FieldChangeHandler } from './fieldChange.ts'
import styles from './OfflinePolicyFields.module.css'

// the policy columns of tile_layers, wms_services and wfs_services
export type OfflinePolicyRow = {
  offline_allowed?: boolean | null
  offline_max_days?: number | null
  offline_max_zoom?: number | null
  offline_max_tiles?: number | null
}

type Props = {
  onChange: FieldChangeHandler
  row: OfflinePolicyRow
  // vectors have no zoom, and no tiles to count
  vector?: boolean
}

export const OfflinePolicyFields = ({
  onChange,
  row,
  vector = false,
}: Props) => {
  const { formatMessage } = useIntl()

  return (
    <div className={styles.container}>
      <div className={styles.title}>
        {formatMessage({
          id: 'offlineMapsPolicyTitle',
          defaultMessage: 'Offline-Karten',
        })}
      </div>
      <SwitchField
        label={formatMessage({
          id: 'offlineMapsPolicyAllowed',
          defaultMessage: 'Herunterladen erlaubt',
        })}
        name="offline_allowed"
        value={row.offline_allowed ?? null}
        onChange={onChange}
        hint={formatMessage({
          id: 'offlineMapsPolicyResponsibility',
          defaultMessage:
            'Sie sind verantwortlich, dass der Anbieter das Herunterladen erlaubt.',
        })}
      />
      {row.offline_allowed === true && (
        <>
          <TextField
            type="number"
            label={formatMessage({
              id: 'offlineMapsPolicyMaxDays',
              defaultMessage: 'Cache-Dauer (Tage)',
            })}
            name="offline_max_days"
            value={row.offline_max_days ?? ''}
            min={1}
            step={1}
            onChange={onChange}
            placeholder={formatMessage({
              id: 'offlineMapsPolicyUnlimited',
              defaultMessage: 'unbegrenzt',
            })}
            hint={formatMessage({
              id: 'offlineMapsPolicyMaxDaysHint',
              defaultMessage:
                'Wie lange die Kacheln auf einem Gerät bleiben dürfen.',
            })}
          />
          {!vector && (
            <>
              <TextField
                type="number"
                label={formatMessage({
                  id: 'offlineMapsPolicyMaxZoom',
                  defaultMessage: 'Max. Zoom für Offline-Downloads',
                })}
                name="offline_max_zoom"
                value={row.offline_max_zoom ?? ''}
                min={0}
                max={22}
                step={1}
                onChange={onChange}
                placeholder={formatMessage({
                  id: 'offlineMapsPolicyNone',
                  defaultMessage: 'keine',
                })}
                hint={formatMessage({
                  id: 'offlineMapsPolicyMaxZoomHint',
                  defaultMessage:
                    'Nur setzen, wenn der Anbieter die Stufe begrenzt.',
                })}
              />
              <TextField
                type="number"
                label={formatMessage({
                  id: 'offlineMapsPolicyMaxTiles',
                  defaultMessage: 'Budget (Kacheln pro Ausschnitt)',
                })}
                name="offline_max_tiles"
                value={row.offline_max_tiles ?? ''}
                min={1}
                step={100}
                onChange={onChange}
                placeholder={formatMessage({
                  id: 'offlineMapsPolicyNoBudget',
                  defaultMessage: 'kein Budget',
                })}
                hint={formatMessage({
                  id: 'offlineMapsPolicyMaxTilesHint',
                  defaultMessage:
                    'Rechnet der Anbieter pro Kachel ab? Dann hier begrenzen.',
                })}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}
