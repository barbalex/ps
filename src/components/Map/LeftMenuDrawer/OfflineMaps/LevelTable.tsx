// The levels of one layer for the current view: tiles and size per level, the
// chosen one highlighted — the numbers the proposal shows, live.
import { useIntl } from 'react-intl'
import { Radio } from '@fluentui/react-components'

import {
  highestLevelOf,
  levelCountsOf,
  LOWEST_CHOOSABLE_LEVEL,
  type LayerPlan,
  type LevelCount,
} from '../../../../modules/offlineMaps/estimate.ts'
import { metresPerPixel } from '../../../../modules/offlineMaps/tileMath.ts'
import type { OfflineBounds } from '../../../../modules/offlineMaps/types.ts'
import { formatBytes, formatCount } from './format.ts'
import styles from './OfflineMaps.module.css'

type Props = {
  bounds: OfflineBounds
  plan: LayerPlan
  // the chosen level
  level: number
  centerLat: number
  // what a tile of the layer weighs: the assumed bytes, or the measured ones
  avgBytes: number
  onPick: (level: number) => void
}

export const LevelTable = ({
  bounds,
  plan,
  level,
  centerLat,
  avgBytes,
  onPick,
}: Props) => {
  const intl = useIntl()
  const counts: LevelCount[] = levelCountsOf(bounds, plan, highestLevelOf(plan))
    .filter(({ level }) => level >= LOWEST_CHOOSABLE_LEVEL)
    // deepest on top
    .reverse()

  return (
    <table className={styles.levelTable}>
      <thead>
        <tr>
          <th>
            {intl.formatMessage({
              id: 'offlineMapsLevel',
              defaultMessage: 'Stufe',
            })}
          </th>
          <th>
            {intl.formatMessage({
              id: 'offlineMapsPerPixel',
              defaultMessage: 'm/Pixel',
            })}
          </th>
          <th>
            {intl.formatMessage({
              id: 'offlineMapsTiles',
              defaultMessage: 'Kacheln',
            })}
          </th>
          <th>
            {intl.formatMessage({
              id: 'offlineMapsCumulative',
              defaultMessage: 'alles bis hier',
            })}
          </th>
        </tr>
      </thead>
      <tbody>
        {counts.map(({ level: l, tiles, cumulative }) => (
          <tr
            key={l}
            className={l === level ? styles.levelChosen : undefined}
          >
            <td>
              <Radio
                className={styles.levelRadio}
                label={intl.formatNumber(l)}
                checked={l === level}
                onChange={() => onPick(l)}
              />
            </td>
            <td>
              {intl.formatMessage(
                { id: 'offlineMapsMetres', defaultMessage: '{metres} m' },
                {
                  metres: intl.formatNumber(metresPerPixel(centerLat, l), {
                    maximumFractionDigits: 2,
                  }),
                },
              )}
            </td>
            <td>{formatCount(intl, tiles)}</td>
            <td>
              {formatCount(intl, cumulative)}
              {' · '}
              {formatBytes(intl, cumulative * avgBytes)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
