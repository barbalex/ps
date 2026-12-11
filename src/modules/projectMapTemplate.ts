import { type } from 'arktype'

// Pseudo background IDs look like UUIDs but need not have an RFC version.
const layerId = type(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i)
export const mapView = type({
  layers: layerId.array(),
  filter: 'Record<string, unknown>[]',
  area: "'all' | 'inside' | 'outside'",
  bounds: ['number', 'number', 'number', 'number'],
})
export type ProjectMapView = typeof mapView.infer
export const templateState = type({
  current: mapView.or('null'),
  initial: mapView.or('null'),
  membership: 'string | null',
})

export type Presentation = {
  id: string
  active: boolean
  background: boolean
}

export const projectViewLayers = (
  order: string[],
  overridden: boolean,
  presentations: Presentation[],
  isBackground: (id: string) => boolean,
) => {
  const visible = new Set(
    presentations
      .filter((p) => overridden || p.active || p.background)
      .map((p) => p.id),
  )
  return order.filter((id) => isBackground(id) || visible.has(id))
}
