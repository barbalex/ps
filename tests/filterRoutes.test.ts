import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// A filter route hands its form the route it lives on (`from`) and the place
// level of the list it filters (`level`, which picks the url key the list
// reads: checks1, checks2, …). Copied from the level above, either one broke
// the level-2 checks filter (an invariant error) and made the level-2 actions
// filter filter the level-1 list.
const routesDir = join(import.meta.dirname, '..', 'src', 'routes')

const filterRoutes = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return filterRoutes(path)
    return entry.name === 'filter.tsx' ? [path] : []
  })

const routes = filterRoutes(routesDir).map((file) => {
  const text = readFileSync(file, 'utf8')
  return {
    file: relative(routesDir, file),
    route: /createFileRoute\(\s*'([^']+)'/.exec(text)?.[1],
    from: /const from =\s*'([^']+)'/.exec(text)?.[1],
    level: /level=\{(\d)\}/.exec(text)?.[1],
  }
})

describe('filter routes', () => {
  it('are found', () => {
    expect(routes.length).toBeGreaterThan(0)
    for (const { file, route } of routes) expect(route, file).toBeDefined()
  })

  it('name their own route as from', () => {
    for (const { file, route, from } of routes) {
      if (from !== undefined) expect(from, file).toBe(route)
    }
  })

  it('pass the level of the place they sit below', () => {
    for (const { file, route, level } of routes) {
      if (level === undefined) continue
      expect(level, file).toBe(route?.includes('$placeId2_') ? '2' : '1')
    }
  })
})
