// The "Herunterladen" tab of the offline maps view: the map picks the area,
// every layer gets a level of its own, the numbers are shown per layer and
// per level and recounted while the map moves, and a budget bites where the
// provider charges (offline-maps-proposal.md, D5 and D6).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useIntl } from 'react-intl'
import {
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverSurface,
  PopoverTrigger,
} from '@fluentui/react-components'
import { BiChevronDown, BiChevronUp, BiMinus, BiPlus } from 'react-icons/bi'
import { useAtomValue, useSetAtom } from 'jotai'

import {
  mapViewportBoundsAtom,
  mapZoomAtom,
  offlineMapsTabAtom,
  onlineAtom,
} from '../../../../store.ts'
import { startDownload } from '../../../../modules/offlineMaps/actions.ts'
import { probeCors } from '../../../../modules/offlineMaps/cors.ts'
import {
  budgetLines,
  budgetsExceeded,
  costBytes,
  costSeconds,
  highestLevelOf,
  LOWEST_CHOOSABLE_LEVEL,
  selectionParts,
  startingLevelOf,
  tileCostOf,
  tilesUpToOf,
  type BudgetLine as BudgetLineData,
  type LayerPlan,
  type SelectionItem,
  type TileCost,
} from '../../../../modules/offlineMaps/estimate.ts'
import { metresPerPixel } from '../../../../modules/offlineMaps/tileMath.ts'
import type { OfflineBounds } from '../../../../modules/offlineMaps/types.ts'
import {
  sampleWms,
  wmsSampleCoords,
  type WmsSample,
} from '../../../../modules/offlineMaps/wms.ts'
import { WFS_MAX_FEATURES, wfsCostOf } from '../../../../modules/offlineMaps/wfs.ts'
import { formatBytes, formatCount, formatDuration } from './format.ts'
import { LevelTable } from './LevelTable.tsx'
import { WfsLayerRow } from './WfsLayerRow.tsx'
import type { WfsMeasureState } from './useWfsMeasure.ts'
import styles from './OfflineMaps.module.css'

type Props = {
  projectId: string
  // the layers allowed for download
  plans: LayerPlan[]
  // the layers active on the map: ticked to begin with
  activeIds: string[]
}

const KM_PER_DEGREE_LAT = 111.32

const centreLat = (bounds: OfflineBounds) => (bounds.swLat + bounds.neLat) / 2

const widthKm = (bounds: OfflineBounds) =>
  (bounds.neLng - bounds.swLng) *
  KM_PER_DEGREE_LAT *
  Math.cos((centreLat(bounds) * Math.PI) / 180)

const heightKm = (bounds: OfflineBounds) =>
  (bounds.neLat - bounds.swLat) * KM_PER_DEGREE_LAT

const without = (record: Record<string, number>, key: string) => {
  const { [key]: _dropped, ...rest } = record
  return rest
}

// what tiles of a layer cost at that layer's pace: assumed for a tile
// server, measured on a sample for a WMS
const Cost = ({ tiles, cost }: { tiles: number; cost: TileCost }) => {
  const intl = useIntl()
  return (
    <>
      {intl.formatMessage(
        {
          id: 'offlineMapsCost',
          defaultMessage: '{tiles} Kacheln · {size} · ca. {time}',
        },
        {
          tiles: formatCount(intl, tiles),
          size: formatBytes(intl, costBytes(cost, tiles)),
          time: formatDuration(intl, costSeconds(cost, tiles)),
        },
      )}
    </>
  )
}

// what a selection uses of a budget, and why there is one
const BudgetLine = ({ line }: { line: BudgetLineData }) => {
  const intl = useIntl()
  if (line.budget === null) return null
  const over = line.used > line.budget
  return (
    <div className={`${styles.budget}${over ? ` ${styles.budgetOver}` : ''}`}>
      <span>
        {line.providerLabel}:{' '}
        {intl.formatMessage(
          {
            id: 'offlineMapsBudgetUsed',
            defaultMessage: '{used} von {budget} Kacheln',
          },
          {
            used: formatCount(intl, line.used),
            budget: formatCount(intl, line.budget),
          },
        )}
        {over &&
          ` ${intl.formatMessage({ id: 'offlineMapsBudgetOver', defaultMessage: 'über dem Budget' })}`}
      </span>
      <Popover
        positioning="below"
        openOnHover
        mouseLeaveDelay={1500}
        trapFocus={false}
      >
        <PopoverTrigger>
          <Button
            appearance="transparent"
            size="small"
          >
            {intl.formatMessage({
              id: 'offlineMapsWhy',
              defaultMessage: 'Warum?',
            })}
          </Button>
        </PopoverTrigger>
        <PopoverSurface>
          <p className={styles.hint}>
            {line.keyKind === 'app' ?
              intl.formatMessage(
                {
                  id: 'offlineMapsBudgetWhyApp',
                  defaultMessage:
                    '{provider} zählt jede Kachel als Anfrage. Das Kontingent gilt für alle Nutzer gemeinsam. Darum begrenzt ein Download {provider} auf {budget} Kacheln.',
                },
                {
                  provider: line.providerLabel,
                  budget: formatCount(intl, line.budget),
                },
              )
            : intl.formatMessage(
                {
                  id: 'offlineMapsBudgetWhyOwn',
                  defaultMessage:
                    'Das Projekt hat für diesen Anbieter ein Budget von {budget} Kacheln festgelegt.',
                },
                { budget: formatCount(intl, line.budget) },
              )
            }
          </p>
        </PopoverSurface>
      </Popover>
    </div>
  )
}

export const DownloadTab = ({ projectId, plans, activeIds }: Props) => {
  const intl = useIntl()
  const bounds = useAtomValue(mapViewportBoundsAtom)
  // the WMS samples are taken at the view's zoom
  const zoom = useAtomValue(mapZoomAtom)
  const isOnline = useAtomValue(onlineAtom)
  const setTab = useSetAtom(offlineMapsTabAtom)
  const today = () =>
    intl.formatDate(new Date(), {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  const [name, setName] = useState(today)
  // the chosen level per layer: a layer is in the download when it has one
  const [levels, setLevels] = useState<Record<string, number>>({})
  const [expanded, setExpanded] = useState<string | null>(null)
  const [storage, setStorage] = useState<{
    usage: number
    quota: number
  } | null>(null)
  // the layers the user unticked: they stay out when the active ones are ticked
  const removed = useRef(new Set<string>())
  const byId = useMemo(
    () => new Map(plans.map((plan) => [plan.id, plan])),
    [plans],
  )

  // the active layers start ticked, at their starting level — as they arrive:
  // the project's layers come with its rows, after the view may have opened
  useEffect(() => {
    if (!bounds) return
    setLevels((prev) => {
      let next = prev
      for (const id of activeIds) {
        const plan = byId.get(id)
        if (!plan || prev[id] !== undefined || removed.current.has(id)) continue
        next = { ...next, [id]: startingLevelOf(bounds, plan) }
      }
      return next
    })
  }, [bounds, activeIds, byId])

  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((estimate) => {
        if (estimate) {
          setStorage({ usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 })
        }
      })
      .catch(() => undefined)
  }, [])

  // per layer: did its server let the page read a tile? A server without
  // CORS renders on the map but cannot be downloaded — it is left out with a
  // hint instead of a download that can only fail. A background's cover is
  // asked the same, apart from its source
  const [readable, setReadable] = useState<Record<string, boolean>>({})
  const [coverReadable, setCoverReadable] = useState<Record<string, boolean>>(
    {},
  )
  // what a WMS layer's tiles were measured at (sampleWms), by layer
  const [samples, setSamples] = useState<Record<string, WmsSample>>({})
  useEffect(() => {
    if (!isOnline) return
    for (const plan of plans) {
      if (levels[plan.id] === undefined) continue
      if (plan.cover && coverReadable[plan.id] === undefined) {
        void probeCors(plan.cover.template, null).then((ok) =>
          setCoverReadable((prev) => ({ ...prev, [plan.id]: ok })),
        )
      }
      if (!plan.resolved.policy.allowed || readable[plan.id] !== undefined) continue
      // a WFS layer is counted, not probed
      if (plan.kind === 'wfs') continue
      if (plan.kind === 'wms') {
        // one sample answers both: whether the service lets the page read
        // it, and what its tiles weigh and take
        // once the view is known: its bounds and its zoom
        if (!bounds || zoom === null) continue
        void sampleWms(plan.wms, wmsSampleCoords(bounds, zoom)).then(
          (sample) => {
            setReadable((prev) => ({ ...prev, [plan.id]: sample.readable }))
            setSamples((prev) => ({ ...prev, [plan.id]: sample }))
          },
        )
      } else {
        void probeCors(plan.template, plan.subdomains).then((ok) =>
          setReadable((prev) => ({ ...prev, [plan.id]: ok })),
        )
      }
    }
  }, [levels, plans, readable, coverReadable, isOnline, bounds, zoom])

  // what the selected WFS layers hold in the area (WfsLayerRow measures)
  const [measures, setMeasures] = useState<
    Record<string, WfsMeasureState | null>
  >({})
  const onMeasure = useCallback(
    (id: string, measure: WfsMeasureState | null) =>
      setMeasures((prev) =>
        prev[id] === measure ? prev : { ...prev, [id]: measure },
      ),
    [],
  )
  const isWfs = (plan: LayerPlan) => plan.kind === 'wfs'
  // a WFS layer with more features than a download takes, or with none,
  // stays out: its row says why
  const wfsDownloadable = (plan: LayerPlan) => {
    const measure = measures[plan.id]
    if (!measure || measure.failed) return true
    return (
      measure.count !== null &&
      measure.count > 0 &&
      measure.count <= WFS_MAX_FEATURES
    )
  }
  // the parts of a layer a download takes. A server the page cannot read is
  // left out, and so is a part whose policy allows nothing — OpenStreetMap's
  // source outside Switzerland; under a cover the other part remains
  const taken = (plan: LayerPlan) => ({
    under: readable[plan.id] !== false && plan.resolved.policy.allowed,
    cover:
      plan.cover !== undefined &&
      coverReadable[plan.id] !== false &&
      plan.cover.resolved.policy.allowed,
  })
  // the layer as the download takes it: a part that is left out counts no
  // tile and is not stored
  const asDownloaded = (plan: LayerPlan): LayerPlan => {
    const parts = taken(plan)
    if (!plan.cover) return plan
    const { cover, resolved, ...rest } = plan
    return {
      ...rest,
      resolved: {
        ...resolved,
        policy: { ...resolved.policy, allowed: parts.under },
      },
      cover: {
        ...cover,
        resolved: {
          ...cover.resolved,
          policy: { ...cover.resolved.policy, allowed: parts.cover },
        },
      },
    }
  }
  const items: SelectionItem[] =
    bounds ?
      Object.entries(levels)
        .flatMap(([id, level]) => {
          const plan = byId.get(id)
          return plan ? [{ plan: asDownloaded(plan), level }] : []
        })
        .filter(
          (item) =>
            item.plan &&
            (taken(item.plan).under || taken(item.plan).cover) &&
            (!isWfs(item.plan) || wfsDownloadable(item.plan)),
        )
    : []
  const lines = bounds ? budgetLines(bounds, items) : []
  const exceeded = budgetsExceeded(lines)
  const tileItems = items.filter(({ plan }) => !isWfs(plan))
  const features = items.filter(({ plan }) => isWfs(plan))
  const counts = bounds ? selectionParts(bounds, tileItems) : []
  const total = counts.reduce((sum, { under, cover }) => sum + under + cover, 0)
  const costOf = (plan: LayerPlan) => tileCostOf(plan, samples[plan.id])
  // the whole selection: bytes and time over its layers, each at its own pace
  const totalCost =
    bounds ?
      tileItems.reduce(
        (sum, { plan }, i) => {
          const count = counts[i].under + counts[i].cover
          const cost = costOf(plan)
          return {
            bytes: sum.bytes + costBytes(cost, count),
            seconds: sum.seconds + costSeconds(cost, count),
          }
        },
        { bytes: 0, seconds: 0 },
      )
    : { bytes: 0, seconds: 0 }
  // the features: counted, and what they weigh and take measured
  const wfsCost = features.reduce(
    (sum, { plan }) => {
      const measure = measures[plan.id]
      if (!measure || measure.failed || measure.count === null) return sum
      const cost = wfsCostOf(measure)
      return {
        bytes: sum.bytes + cost.bytes,
        seconds: sum.seconds + cost.seconds,
        count: sum.count + measure.count,
      }
    },
    { bytes: 0, seconds: 0, count: 0 },
  )
  // a selected layer nobody counted: the total shows what is known, and more
  const featuresUnknown =
    features.some(({ plan }) => measures[plan.id]?.count == null) &&
    features.some(({ plan }) => measures[plan.id]?.count != null)
  const canStart = !!bounds && isOnline && (total > 0 || features.length > 0) && !exceeded

  const toggle = (plan: LayerPlan) => {
    if (levels[plan.id] === undefined && bounds) {
      removed.current.delete(plan.id)
      setLevels((prev) => ({
        ...prev,
        [plan.id]: startingLevelOf(bounds, plan),
      }))
    } else {
      removed.current.add(plan.id)
      setLevels((prev) => without(prev, plan.id))
    }
  }

  const setLevel = (plan: LayerPlan, level: number) =>
    setLevels((prev) => ({
      ...prev,
      [plan.id]: Math.max(
        LOWEST_CHOOSABLE_LEVEL,
        Math.min(level, highestLevelOf(plan)),
      ),
    }))

  // who serves a layer and on whose key: a WMS or WFS layer names its
  // service — a tile layer its provider, and whether that is the app's key.
  // A background names both of its parts: swisstopo's map in der Schweiz,
  // its source ausserhalb — and says when that one downloads nothing there
  const inside = intl.formatMessage({
    id: 'offlineMapsInsideSwitzerland',
    defaultMessage: 'in der Schweiz',
  })
  const outside = intl.formatMessage({
    id: 'offlineMapsOutsideSwitzerland',
    defaultMessage: 'ausserhalb der Schweiz',
  })
  const notDownloadable = intl.formatMessage({
    id: 'offlineMapsNotDownloadable',
    defaultMessage: 'nicht herunterladbar',
  })
  const sourceOf = (plan: LayerPlan, withKey: boolean) =>
    `${plan.resolved.provider.label}${withKey ?
      ` · ${intl.formatMessage({
        id: 'offlineMapsAppKey',
        defaultMessage: 'App-Schlüssel',
      })}`
    : ''}`

  const metaOf = (plan: LayerPlan) => {
    if (plan.kind === 'wms') return `WMS · ${plan.resolved.provider.label}`
    if (plan.kind === 'wfs') return `WFS · ${plan.resolved.provider.label}`
    if (!plan.cover) {
      return `${plan.resolved.provider.label} · ${
        plan.resolved.keyKind === 'app' ?
          intl.formatMessage({
            id: 'offlineMapsAppKey',
            defaultMessage: 'App-Schlüssel',
          })
        : intl.formatMessage({
            id: 'offlineMapsOwnKey',
            defaultMessage: 'eigener Schlüssel',
          })
      }`
    }
    const cover = `${plan.cover.resolved.provider.label} · ${inside}${
      plan.cover.resolved.policy.budget === null ?
        ` · ${intl.formatMessage({ id: 'offlineMapsNoBudget', defaultMessage: 'kein Budget' })}`
      : ''
    }`
    const location = plan.cover.transparent ? intl.formatMessage({
      id: 'offlineMapsUnderlay', defaultMessage: 'Unterlage (auch in der Schweiz)',
    }) : outside
    const source = taken(plan).under ?
        `${sourceOf(plan, plan.resolved.keyKind === 'app')} · ${location}`
      : `${plan.resolved.provider.label} · ${location} · ${notDownloadable}`
    return `${cover} · ${source}`
  }

  const start = async () => {
    if (!bounds || !canStart) return
    await startDownload({
      name: name.trim() || today(),
      projectId,
      bounds,
      layers: items,
    })
    setTab('downloaded')
  }

  return (
    <div className={styles.tab}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>
          {intl.formatMessage({
            id: 'offlineMapsName',
            defaultMessage: 'Name',
          })}
        </span>
        <Input
          value={name}
          onChange={(_event, data) => setName(data.value)}
          className={styles.input}
        />
      </label>
      <p className={styles.area}>
        {bounds ?
          intl.formatMessage(
            {
              id: 'offlineMapsArea',
              defaultMessage:
                'Ausschnitt: {width} km × {height} km · {area} km²',
            },
            {
              width: intl.formatNumber(widthKm(bounds), {
                maximumFractionDigits: 1,
              }),
              height: intl.formatNumber(heightKm(bounds), {
                maximumFractionDigits: 1,
              }),
              area: intl.formatNumber(widthKm(bounds) * heightKm(bounds), {
                maximumFractionDigits: 0,
              }),
            },
          )
        : intl.formatMessage({
            id: 'offlineMapsNoView',
            defaultMessage:
              'Die Karte verschieben und zoomen, bis der Ausschnitt passt.',
          })
        }
      </p>
      <div className={styles.sectionTitle}>
        {intl.formatMessage({
          id: 'offlineMapsLayers',
          defaultMessage: 'Ebenen',
        })}
      </div>
      {plans.length === 0 && (
        <p className={styles.hint}>
          {intl.formatMessage({
            id: 'offlineMapsNoLayers',
            defaultMessage:
              'Keine Ebene darf heruntergeladen werden. Eigene Anbieter im Config-Tab einer Kachelebene freischalten.',
          })}
        </p>
      )}
      {plans.map((plan) => {
        const level = levels[plan.id]
        const selected = level !== undefined
        if (plan.kind === 'wfs') {
          const noBudget =
            plan.resolved.policy.budget === null ?
              ` · ${intl.formatMessage({ id: 'offlineMapsNoBudget', defaultMessage: 'kein Budget' })}`
            : ''
          return (
            <div
              key={plan.id}
              className={styles.layer}
            >
              <WfsLayerRow
                plan={plan}
                bounds={bounds}
                selected={selected}
                meta={`${metaOf(plan)}${noBudget}`}
                onToggle={() => toggle(plan)}
                onMeasure={onMeasure}
              />
            </div>
          )
        }
        const highest = highestLevelOf(plan)
        // the layer as the download takes it: a part left out counts no tile
        const downloaded = asDownloaded(plan)
        const parts = taken(plan)
        const tiles =
          bounds && selected ?
            tilesUpToOf(bounds, downloaded, Math.min(level, highest))
          : 0
        return (
          <div
            key={plan.id}
            className={styles.layer}
          >
            <Checkbox
              checked={selected}
              onChange={() => toggle(plan)}
              label={plan.label}
            />
            <div className={styles.layerMeta}>
              {metaOf(plan)}
              {!plan.cover &&
                plan.resolved.policy.budget === null &&
                ` · ${intl.formatMessage({ id: 'offlineMapsNoBudget', defaultMessage: 'kein Budget' })}`}
            </div>
            {selected && !parts.under && !plan.cover && (
              <p className={styles.hint}>
                {intl.formatMessage({
                  id: 'offlineMapsLayerNotReadable',
                  defaultMessage:
                    'Der Anbieter erlaubt der App nicht, seine Kacheln zu lesen. Herunterladen geht nicht, auf der Karte bleibt die Ebene sichtbar.',
                })}
              </p>
            )}
            {selected && !parts.under && !!plan.cover && (
              <p className={styles.hint}>
                {plan.cover.transparent ?
                  intl.formatMessage({
                    id: 'offlineMapsUnderlayNotDownloadable',
                    defaultMessage: '{provider} kann als Unterlage nicht heruntergeladen werden.',
                  }, { provider: plan.resolved.provider.label })
                : plan.resolved.policy.allowed ?
                  intl.formatMessage(
                    {
                      id: 'offlineMapsOutsideNotReadable',
                      defaultMessage:
                        'Ausserhalb der Schweiz lässt {provider} die App nicht, seine Kacheln zu lesen. Dort kann nichts heruntergeladen werden.',
                    },
                    { provider: plan.resolved.provider.label },
                  )
                : intl.formatMessage(
                    {
                      id: 'offlineMapsOutsideNotDownloadable',
                      defaultMessage:
                        'Ausserhalb der Schweiz lässt sich {provider} nicht herunterladen.',
                    },
                    { provider: plan.resolved.provider.label },
                  )}
              </p>
            )}
            {selected && !parts.cover && !!plan.cover && (
              <p className={styles.hint}>
                {intl.formatMessage(
                  {
                    id: 'offlineMapsCoverNotReadable',
                    defaultMessage:
                      'In der Schweiz lässt {provider} die App nicht, seine Kacheln zu lesen. Dort kann nichts heruntergeladen werden.',
                  },
                  { provider: plan.cover.resolved.provider.label },
                )}
              </p>
            )}
            {selected && (parts.under || parts.cover) && (
              <>
                <div className={styles.stepper}>
                  <Button
                    appearance="outline"
                    icon={<BiMinus />}
                    size="small"
                    aria-label={intl.formatMessage({
                      id: 'offlineMapsLevelDown',
                      defaultMessage: 'Stufe senken',
                    })}
                    disabled={level <= LOWEST_CHOOSABLE_LEVEL}
                    onClick={() => setLevel(plan, level - 1)}
                  />
                  <span className={styles.stepperValue}>
                    {intl.formatMessage(
                      {
                        id: 'offlineMapsUpToLevel',
                        defaultMessage: 'bis Stufe {level} · {metres} m/Pixel',
                      },
                      {
                        level,
                        metres: intl.formatNumber(
                          bounds ? metresPerPixel(centreLat(bounds), level) : 0,
                          { maximumFractionDigits: 2 },
                        ),
                      },
                    )}
                  </span>
                  <Button
                    appearance="outline"
                    icon={<BiPlus />}
                    size="small"
                    aria-label={intl.formatMessage({
                      id: 'offlineMapsLevelUp',
                      defaultMessage: 'Stufe erhöhen',
                    })}
                    disabled={level >= highest}
                    onClick={() => setLevel(plan, level + 1)}
                  />
                </div>
                <div className={styles.counts}>
                  <Cost
                    tiles={tiles}
                    cost={costOf(plan)}
                  />
                </div>
                <Button
                  appearance="transparent"
                  size="small"
                  className={styles.expand}
                  icon={
                    expanded === plan.id ? <BiChevronUp /> : <BiChevronDown />
                  }
                  onClick={() =>
                    setExpanded(expanded === plan.id ? null : plan.id)
                  }
                >
                  {intl.formatMessage({
                    id: 'offlineMapsShowLevels',
                    defaultMessage: 'Stufen anzeigen',
                  })}
                </Button>
                {expanded === plan.id && bounds && (
                  <LevelTable
                    bounds={bounds}
                    plan={downloaded}
                    level={Math.min(level, highest)}
                    centerLat={centreLat(bounds)}
                    avgBytes={costOf(plan).avgBytes}
                    onPick={(picked) => setLevel(plan, picked)}
                  />
                )}
              </>
            )}
          </div>
        )
      })}
      {lines.map((line) => (
        <BudgetLine
          key={line.groupId}
          line={line}
        />
      ))}
      {items.length > 0 && bounds && (
        <p className={styles.summary}>
          {features.length === 0 ?
            intl.formatMessage(
              {
                id: 'offlineMapsTotal',
                defaultMessage: 'Total: {tiles} Kacheln · {size} · ca. {time}',
              },
              {
                tiles: formatCount(intl, total),
                size: formatBytes(intl, totalCost.bytes),
                time: formatDuration(intl, totalCost.seconds),
              },
            )
          : intl.formatMessage(
              {
                id: 'offlineMapsTotalWithFeatures',
                defaultMessage:
                  'Total: {tiles} Kacheln, {features} Objekte · {size} · ca. {time}',
              },
              {
                tiles: formatCount(intl, total),
                features: `${formatCount(intl, wfsCost.count)}${featuresUnknown ? '+' : ''}`,
                size: formatBytes(intl, totalCost.bytes + wfsCost.bytes),
                time: formatDuration(intl, totalCost.seconds + wfsCost.seconds),
              },
            )
          }
        </p>
      )}
      {storage && (
        <p className={styles.hint}>
          {intl.formatMessage(
            {
              id: 'offlineMapsStorageFree',
              defaultMessage:
                'Speicher frei auf diesem Gerät: {free} von {quota}',
            },
            {
              free: formatBytes(
                intl,
                Math.max(0, storage.quota - storage.usage),
              ),
              quota: formatBytes(intl, storage.quota),
            },
          )}
        </p>
      )}
      <Button
        appearance="primary"
        disabled={!canStart}
        onClick={start}
      >
        {intl.formatMessage({
          id: 'offlineMapsStart',
          defaultMessage: 'Herunterladen',
        })}
      </Button>
      {!isOnline && (
        <p className={styles.hint}>
          {intl.formatMessage({
            id: 'offlineMapsOfflineHint',
            defaultMessage:
              'Ohne Verbindung kann nichts heruntergeladen werden.',
          })}
        </p>
      )}
    </div>
  )
}
