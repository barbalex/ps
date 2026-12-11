import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  Button,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components'
import { usePGlite } from '@electric-sql/pglite-react'
import { useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtomValue, useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { isBackgroundLayerId } from '../layers/backgroundLayers.ts'
import { requirePostgrestToken } from '../../../modules/fetchPostgrestToken.ts'
import { useMayDesignProject } from '../../../modules/useMayDesignProject.ts'
import { useUrlDesigning } from '../../../modules/useUrlDesigning.ts'
import { useUrlLayers } from '../../../modules/useUrlLayers.ts'
import { useUrlFilter } from '../../../modules/useUrlFilter.ts'
import { useOwnLayerScope } from '../../../modules/useOwnLayerScope.ts'
import { projectAreaModesAtom } from '../../../modules/useProjectAreaFilter.ts'
import { mapCreationAtom } from '../../../modules/mapCreation.ts'
import {
  mapView,
  projectViewLayers,
  templateState,
  type Presentation,
  type ProjectMapView,
} from '../../../modules/projectMapTemplate.ts'
import {
  addNotificationAtom,
  drawingOnMapAtom,
  mapBoundsAtom,
  mapInfoAtom,
  mapViewportBoundsAtom,
  onlineAtom,
  personalClusteringAtom,
  personalMapCrsAtom,
  postgrestClientAtom,
  store,
} from '../../../store.ts'

const presentationsSql = `
  SELECT lp.layer_presentation_id AS id, lp.active, coalesce(t.is_background,false) AS background
  FROM layer_presentations lp LEFT JOIN tile_layers t USING (tile_layer_id)
  WHERE lp.project_id = $1`

export const ProjectMapTemplate = ({
  projectId,
  userId,
  children,
}: {
  projectId: string
  userId: string
  children: (menu: React.ReactNode) => React.ReactNode
}) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const client = useAtomValue(postgrestClientAtom)
  const online = useAtomValue(onlineAtom)
  const mayDesign = useMayDesignProject(projectId)
  const [designing] = useUrlDesigning(projectId)
  const { layers, isOverridden } = useUrlLayers()
  const { subprojectId, areaMode } = useOwnLayerScope()
  const [filter] = useUrlFilter('subprojects')
  const { subprojectId: routeSubproject } = useParams({ strict: false })
  const { search, pathname, state } = useLocation()
  const navigate = useNavigate()
  const bounds = useAtomValue(mapViewportBoundsAtom)
  const drawing = useAtomValue(drawingOnMapAtom)
  const creating = useAtomValue(mapCreationAtom)
  const notify = useSetAtom(addNotificationAtom)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    if (!client) throw new Error('PostgREST is not ready')
    const token = await requirePostgrestToken(userId)
    const { data, error } = await client
      .rpc(name, { p_project_id: projectId, ...args })
      .setHeader('Authorization', `Bearer ${token}`)
    if (error) throw new Error(error.message)
    return data
  }
  const read = async () =>
    templateState.assert(await rpc('project_map_template'))
  const cache = useQueryClient()
  const queryKey = ['projectMapTemplate', userId, projectId]
  const query = useQuery({
    queryKey,
    queryFn: read,
    enabled: !!client && online,
  })

  // Only projects for which this member adopted a template get a device
  // fallback. The URL still wins, including an explicitly empty layer list.
  const key = `projectMapView:${userId}:${projectId}`
  const receiptKey = `${key}:membership`
  const [installed, setInstalled] = useState(() =>
    localStorage.getItem(receiptKey),
  )
  const [stored] = useState((): ProjectMapView | null => {
    const json = localStorage.getItem(key)
    if (!json) return null
    try {
      return mapView.assert(JSON.parse(json))
    } catch (error) {
      console.warn('Cannot restore the saved project map view:', error)
      return null
    }
  })
  const [plainEntry] = useState(
    () =>
      !routeSubproject &&
      !['layers', 'f-subprojects', 'mapOverview'].some((k) => k in search) &&
      (state.mapProjectSwitch === projectId ||
        !('c' in search || 'z' in search)),
  )
  const entryPath = useRef(pathname)
  const initialized = useRef(false)
  const interacted = useRef(false)
  useEffect(() => {
    const changed = () => {
      interacted.current = true
    }
    window.addEventListener('pointerdown', changed, true)
    window.addEventListener('keydown', changed, true)
    window.addEventListener('wheel', changed, true)
    return () => {
      window.removeEventListener('pointerdown', changed, true)
      window.removeEventListener('keydown', changed, true)
      window.removeEventListener('wheel', changed, true)
    }
  }, [])
  const [tracking, setTracking] = useState(false)
  const apply = async (view: ProjectMapView, resetPreferences: boolean) => {
    const rows =
      resetPreferences ?
        (await db.query<Presentation>(presentationsSql, [projectId])).rows
      : []
    if (!alive.current) return false
    // The local sync may still be receiving presentations. Keep their IDs:
    // the renderer resolves them only within the current project's layers.
    const ids = view.layers
    await navigate({
      to: '.',
      search: (prev) => ({
        ...prev,
        layers: ids.join(','),
        'f-subprojects': view.filter.length ? view.filter : undefined,
        mapOverview: routeSubproject ? projectId : undefined,
      }),
      replace: true,
    })
    if (!alive.current) return false
    store.set(projectAreaModesAtom, (prev) => ({
      ...prev,
      [projectId]: view.area,
    }))
    store.set(mapInfoAtom, null)
    if (resetPreferences) {
      store.set(personalMapCrsAtom, (prev) => {
        const next = { ...prev }
        delete next[`${userId}:${projectId}`]
        return next
      })
      store.set(personalClusteringAtom, (prev) => {
        const next = { ...prev }
        for (const { id } of rows) delete next[`${userId}:${id}`]
        return next
      })
    }
    const [south, west, north, east] = view.bounds
    store.set(mapBoundsAtom, [
      [south, west],
      [north, east],
    ])
    localStorage.setItem(key, JSON.stringify(view))
    setTracking(true)
    return true
  }

  const markInstalled = (membership: string) => {
    localStorage.setItem(receiptKey, membership)
    setInstalled(membership)
  }
  const report = (error: unknown) =>
    notify({
      intent: 'error',
      body: error instanceof Error ? error.message : String(error),
    })

  const handlingSeed = useRef<string | null>(null)
  const initialize = useEffectEvent(async () => {
    const membership = query.data?.membership
    const freshSeed =
      membership && installed !== membership && query.data?.initial
    if (
      (freshSeed ? handlingSeed.current === membership : initialized.current) ||
      !bounds ||
      (!stored && !query.data)
    )
      return
    initialized.current = true
    if (freshSeed) handlingSeed.current = membership
    const view = freshSeed || stored
    if (!view) return
    try {
      if (
        plainEntry &&
        !interacted.current &&
        pathname === entryPath.current &&
        !drawing &&
        !creating
      ) {
        if (!(await apply(view, !!freshSeed))) return
      } else if (freshSeed) {
        // A deep link opens as sent. Keep the seed for the next plain visit.
        localStorage.setItem(key, JSON.stringify(view))
      } else {
        setTracking(true)
      }
      if (membership && freshSeed) markInstalled(membership)
    } catch (error) {
      initialized.current = false
      handlingSeed.current = null
      report(error)
    }
  })
  const hasBounds = bounds !== null
  useEffect(() => {
    void initialize()
  }, [hasBounds, query.data, stored])

  // Acknowledge only after installation; an offline restore never needs
  // the server. Reconnect retries without resetting the member's map.
  const receipt = query.data?.membership
  const acknowledgeInstalled = useEffectEvent(async () => {
    if (!receipt || installed !== receipt || !online) return
    try {
      await rpc('acknowledge_project_map_template', { p_membership: receipt })
      cache.setQueryData(queryKey, (prev: typeof query.data) =>
        prev?.membership === receipt ?
          { ...prev, initial: null, membership: null }
        : prev,
      )
    } catch (error) {
      report(error)
    }
  })
  useEffect(() => {
    void acknowledgeInstalled()
  }, [receipt, online, installed, query.dataUpdatedAt])

  const effectiveFilter =
    subprojectId ? [{ subproject_id: subprojectId }] : filter
  const currentBounds =
    bounds &&
    ([bounds.swLat, bounds.swLng, bounds.neLat, bounds.neLng] as const)
  const capture = (ids: string[]): ProjectMapView => {
    if (!currentBounds) throw new Error('Map extent is not ready')
    return {
      layers: ids,
      filter: effectiveFilter,
      area: areaMode,
      bounds: [...currentBounds],
    }
  }
  const personalView =
    tracking && isOverridden && currentBounds ? capture(layers) : null
  const personal =
    personalView && mapView.allows(personalView) ?
      JSON.stringify(personalView)
    : null
  useEffect(() => {
    if (personal) localStorage.setItem(key, personal)
  }, [key, personal])

  const manage = designing && mayDesign
  const saved = formatMessage({
    id: 'mapTemplateSaved',
    defaultMessage: 'Kartenvorlage gespeichert.',
  })
  const applied = formatMessage({
    id: 'mapTemplateApplied',
    defaultMessage: 'Kartenvorlage angewendet.',
  })
  const act = async (save: boolean) => {
    if (
      !save &&
      !window.confirm(
        formatMessage({
          id: 'mapTemplateConfirm',
          defaultMessage:
            'Deine Kartenansicht für dieses Projekt durch die Vorlage ersetzen?',
        }),
      )
    )
      return
    setBusy(true)
    try {
      if (save) {
        const { rows } = await db.query<Presentation>(presentationsSql, [
          projectId,
        ])
        await rpc('save_project_map_template', {
          p_view: capture(
            projectViewLayers(layers, isOverridden, rows, isBackgroundLayerId),
          ),
        })
      } else {
        const { current, membership } = await read()
        if (!current)
          throw new Error(
            formatMessage({
              id: 'mapTemplateMissing',
              defaultMessage:
                'Für dieses Projekt ist keine Kartenvorlage gespeichert.',
            }),
          )
        if (!(await apply(current, true))) return
        if (membership) markInstalled(membership)
      }
      notify({ intent: 'success', body: save ? saved : applied })
      await query.refetch()
    } catch (error) {
      report(error)
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const menu = (
    <Menu
      onOpenChange={(_, { open }) => {
        if (open && online && client && !query.data?.current)
          void query.refetch()
      }}
    >
      <MenuTrigger disableButtonEnhancement>
        <Button disabled={busy || !!creating || drawing}>
          {formatMessage({
            id: 'mapTemplate',
            defaultMessage: 'Kartenvorlage',
          })}
        </Button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {manage && (
            <MenuItem
              disabled={!online || !client || !bounds}
              onClick={() => void act(true)}
            >
              {formatMessage({
                id: 'mapTemplateSave',
                defaultMessage: 'Aktuelle Karte als Projektvorlage speichern',
              })}
            </MenuItem>
          )}
          <MenuItem
            disabled={!online || !client || query.data?.current === null}
            onClick={() => void act(false)}
          >
            {formatMessage({
              id: 'mapTemplateApply',
              defaultMessage: 'Projektvorlage anwenden',
            })}
          </MenuItem>
          {query.error && <div role="alert">{query.error.message}</div>}
        </MenuList>
      </MenuPopover>
    </Menu>
  )
  return children(menu)
}
