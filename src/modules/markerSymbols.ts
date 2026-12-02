import { GenIcon, type IconTree, type IconType } from 'react-icons'
import { catalogUrl, markerShardUrls } from 'virtual:marker-symbol-assets'
import { markerShardIndex } from './markerShardIndex.ts'

// Keep a durable copy even on the first, not-yet-service-worker-controlled
// page. Only the designer needs the index; a synced style names its shard.
async function readAsset<T>(url: string): Promise<T> {
  const cache = await caches.open('marker-symbols')
  const hit = await cache.match(url)
  if (hit) return hit.json()
  const response = await fetch(url)
  if (!response.ok)
    throw new Error(`Marker symbols: ${response.status} fetching ${url}`)
  const data: T = await response.clone().json()
  await cache.put(url, response)
  return data
}

const icons = new Map<string, IconType>()
const loads = new Map<number, Promise<void>>()
const subscribers = new Set<() => void>()
export const subscribeMarkerSymbols = (notify: () => void) => {
  subscribers.add(notify)
  return () => {
    subscribers.delete(notify)
  }
}
export const markerSymbol = (name: string) => icons.get(name)

function loadShard(index: number) {
  const existing = loads.get(index)
  if (existing) return existing
  const load = readAsset<Record<string, IconTree>>(markerShardUrls[index])
    .then((trees) => {
      for (const [name, tree] of Object.entries(trees))
        icons.set(name, GenIcon(tree))
      for (const notify of subscribers) notify()
    })
    .catch((error: unknown) => {
      loads.delete(index)
      throw error
    })
  loads.set(index, load)
  return load
}

export const loadMarkerSymbols = (names: string[]) =>
  Promise.all(
    [
      ...new Set(
        names.map((name) => markerShardIndex(name, markerShardUrls.length)),
      ),
    ].map(loadShard),
  )

export async function loadMarkerCatalog() {
  const names = await readAsset<string[]>(catalogUrl)
  const selectable = names.filter((name) => !/(?:Mp|K|KPlus)$/.test(name))
  await loadMarkerSymbols(selectable)
  return selectable
}
