import {
  describe,
  isNumber,
  isObject,
  validator,
  was,
  type Validator,
} from './validator.ts'

// Plain validators instead of arktype schemas: this module is loaded with
// the map, and arktype + @ark/schema (~47 KB gz) came along with it. They
// read as the schemas did — nothing a browser kept or a dump carries is
// refused that was read before (tests/projectMapTemplate.test.ts).

// Pseudo background IDs look like UUIDs but need not have an RFC version.
const layerIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const isLayerId = (value: unknown): value is string =>
  typeof value === 'string' && layerIdPattern.test(value)

const areas = ['all', 'inside', 'outside'] as const

export type ProjectMapView = {
  layers: string[]
  filter: Record<string, unknown>[]
  area: (typeof areas)[number]
  bounds: [number, number, number, number]
}

/** where a view is not a map view; `at` names it in the words, as `initial.` */
const viewProblem = (
  view: Record<string, unknown>,
  at: string,
): string | null => {
  const { layers, filter, area, bounds } = view
  if (!Array.isArray(layers)) {
    return `${at}layers must be an array (was ${was(view, 'layers')})`
  }
  const layer = layers.findIndex((id) => !isLayerId(id))
  if (layer !== -1) {
    return `${at}layers[${layer}] must be a layer id (was ${describe(layers[layer])})`
  }
  if (!Array.isArray(filter)) {
    return `${at}filter must be an array (was ${was(view, 'filter')})`
  }
  const entry = filter.findIndex((record) => !isObject(record))
  if (entry !== -1) {
    return `${at}filter[${entry}] must be an object (was ${describe(filter[entry])})`
  }
  if (!(areas as readonly unknown[]).includes(area)) {
    return `${at}area must be "all", "inside" or "outside" (was ${was(view, 'area')})`
  }
  if (!Array.isArray(bounds)) {
    return `${at}bounds must be an array (was ${was(view, 'bounds')})`
  }
  if (bounds.length !== 4) {
    return `${at}bounds must be exactly length 4 (was ${bounds.length})`
  }
  const bound = bounds.findIndex((number) => !isNumber(number))
  if (bound !== -1) {
    return `${at}bounds[${bound}] must be a number (was ${describe(bounds[bound])})`
  }
  return null
}

export const mapView: Validator<ProjectMapView> = validator((value) =>
  isObject(value) ?
    viewProblem(value, '')
  : `must be an object (was ${describe(value)})`,
)

export type TemplateState = {
  current: ProjectMapView | null
  initial: ProjectMapView | null
  membership: string | null
}

const viewKeys = ['current', 'initial'] as const

export const templateState: Validator<TemplateState> = validator((value) => {
  if (!isObject(value)) return `must be an object (was ${describe(value)})`
  for (const key of viewKeys) {
    const view = value[key]
    if (view === null) continue
    if (!isObject(view)) {
      return `${key} must be an object or null (was ${was(value, key)})`
    }
    const problem = viewProblem(view, `${key}.`)
    if (problem !== null) return problem
  }
  const membership = value.membership
  if (membership !== null && typeof membership !== 'string') {
    return `membership must be a string or null (was ${was(value, 'membership')})`
  }
  return null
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
