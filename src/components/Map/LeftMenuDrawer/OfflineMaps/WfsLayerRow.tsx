// A WFS layer in the download tab: no level — its features are counted, and
// what they weigh and take is measured on a sample (useWfsMeasure). More
// features than a download takes, or none: the layer is not downloaded, and
// the row says why
import { useEffect } from 'react'
import { useIntl } from 'react-intl'
import { Checkbox } from '@fluentui/react-components'

import {
  WFS_MAX_FEATURES,
  wfsCostOf,
} from '../../../../modules/offlineMaps/wfs.ts'
import type { LayerPlan } from '../../../../modules/offlineMaps/estimate.ts'
import type { OfflineBounds } from '../../../../modules/offlineMaps/types.ts'
import { formatBytes, formatCount, formatDuration } from './format.ts'
import { useWfsMeasure, type WfsMeasureState } from './useWfsMeasure.ts'
import styles from './OfflineMaps.module.css'

type Props = {
  plan: LayerPlan
  bounds: OfflineBounds | null
  selected: boolean
  meta: string
  onToggle: () => void
  // what the area holds, for the totals: null while unknown or unselected
  onMeasure: (id: string, measure: WfsMeasureState | null) => void
}

export const WfsLayerRow = ({
  plan,
  bounds,
  selected,
  meta,
  onToggle,
  onMeasure,
}: Props) => {
  const intl = useIntl()
  const measure = useWfsMeasure(
    plan.kind === 'wfs' ? plan.wfs : null,
    bounds,
    selected,
  )
  useEffect(() => {
    onMeasure(plan.id, selected ? measure : null)
  }, [plan.id, selected, measure, onMeasure])

  const hint = (
    id: string,
    defaultMessage: string,
    values?: Record<string, string | number>,
  ) => (
    <p className={styles.hint}>
      {intl.formatMessage({ id, defaultMessage }, values)}
    </p>
  )
  const tooMany =
    !!measure && measure.count !== null && measure.count > WFS_MAX_FEATURES
  // what a selected layer's area holds
  const summary = (() => {
    if (!selected) return null
    if (!measure) return hint('offlineMapsCounting', 'zählt…')
    if (measure.failed) {
      return hint(
        'offlineMapsCountFailed',
        'Der Dienst antwortete nicht. Die Anzahl Objekte ist unbekannt.',
      )
    }
    if (measure.count === null) {
      return hint(
        'offlineMapsCountUnknown',
        'Der Dienst zählt seine Objekte nicht. Die Anzahl ist unbekannt.',
      )
    }
    if (measure.count === 0) {
      return hint(
        'offlineMapsNoFeatures',
        'Keine Objekte in diesem Ausschnitt.',
      )
    }
    if (tooMany) {
      return hint(
        'offlineMapsTooManyFeatures',
        'Mehr als {max} Objekte in diesem Ausschnitt: den Ausschnitt verkleinern oder die Ebene nicht herunterladen.',
        { max: formatCount(intl, WFS_MAX_FEATURES) },
      )
    }
    const cost = wfsCostOf(measure)
    return (
      <div className={styles.counts}>
        {intl.formatMessage(
          {
            id: 'offlineMapsCostFeatures',
            defaultMessage: '{features} Objekte · {size} · ca. {time}',
          },
          {
            features: formatCount(intl, measure.count),
            size: formatBytes(intl, cost.bytes),
            time: formatDuration(intl, cost.seconds),
          },
        )}
      </div>
    )
  })()

  return (
    <>
      <Checkbox
        checked={selected}
        onChange={onToggle}
        label={plan.label}
      />
      <div className={styles.layerMeta}>{meta}</div>
      {summary}
    </>
  )
}
