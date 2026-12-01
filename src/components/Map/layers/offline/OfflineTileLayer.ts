// A Leaflet TileLayer that answers from the offline maps store first, online
// or not: a stored tile is shown from the device; offline, a tile beyond the
// downloaded level is scaled up from its nearest stored parent, and one that
// is not there gets a hatched placeholder. Network requests go through the
// scheduler (capped, with a timeout) and their outcomes feed the connection
// state (offline-maps-proposal.md, "Serving"). A server that refuses to be
// read (no CORS) is shown the way Leaflet always showed it, as an image: it
// renders as before, it just cannot be downloaded.

import { TileLayer } from 'leaflet'
import type {
  Coords,
  DoneCallback,
  LeafletMap,
  TileLayerOptions,
} from 'leaflet'

import type { Coverage } from '../../../../modules/offlineMaps/coverage.ts'
import {
  markSourceLackingCors,
  sourceLacksCors,
} from '../../../../modules/offlineMaps/cors.ts'
import { coveringEntries } from '../../../../modules/offlineMaps/coverage.ts'
import { resolveOfflineTile } from '../../../../modules/offlineMaps/offlineTile.ts'
import { objectUrlFor } from '../../../../modules/offlineMaps/objectUrls.ts'
import { classifyFetchError } from '../../../../modules/offlineMaps/requestScheduler.ts'
import {
  offsetInAncestor,
  TILE_SIZE,
  type TileCoords,
} from '../../../../modules/offlineMaps/tileMath.ts'
import { isRetina } from '../../../../modules/offlineMaps/tileKeys.ts'
import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'

import './offlineTileLayer.css'

export type OfflineTileLayerOptions = TileLayerOptions & {
  offline: OfflineTileHost
}

type Resolved = Awaited<ReturnType<typeof resolveOfflineTile>>

const toCoords = (coords: Coords): TileCoords => ({
  z: coords.z,
  x: coords.x,
  y: coords.y,
})

export class OfflineTileLayer extends TileLayer<OfflineTileLayerOptions> {
  private aborts = new Map<HTMLElement, AbortController>()
  private objectUrls = new Map<HTMLElement, string>()
  private unsubscribe?: () => void

  onAdd(map: LeafletMap) {
    // the connection state or the downloaded areas changed: what can be
    // shown, and what may be requested, changed with them
    this.unsubscribe = this.options.offline.subscribe(() => this.redraw())
    super.onAdd(map)
  }

  onRemove(map: LeafletMap) {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    super.onRemove(map)
  }

  _isValidTile(coords: Coords): boolean {
    if (!super._isValidTile(coords)) return false
    const host = this.options.offline
    // offline, a tile outside every downloaded area is not requested at all
    if (host.state() !== 'offline') return true
    return (
      coveringEntries(host.coverage(), host.sourceKey, toCoords(coords))
        .length > 0
    )
  }

  _removeTile(key: string) {
    const el = this._tiles[key]?.el
    this.aborts.get(el)?.abort()
    this.aborts.delete(el)
    const url = this.objectUrls.get(el)
    if (url) URL.revokeObjectURL(url)
    this.objectUrls.delete(el)
    super._removeTile(key)
  }

  createTile(coords: Coords, done: DoneCallback): HTMLElement {
    const host = this.options.offline
    const tile = document.createElement('img')
    tile.alt = ''
    const url = this.getTileUrl(coords)
    // which tile this is, whatever serves it: the device or the network
    tile.dataset.tileUrl = url
    void this.load(tile, {
      coords: toCoords(coords),
      retina: isRetina(),
      coverage: host.coverage(),
      offline: host.state() === 'offline',
      url,
      done,
    })
    return tile
  }

  private async load(
    el: HTMLImageElement,
    context: {
      coords: TileCoords
      retina: boolean
      coverage: Coverage
      offline: boolean
      url: string
      done: DoneCallback
    },
  ) {
    const host = this.options.offline
    const resolved = await resolveOfflineTile(
      (tileKey) => host.store().getTile(tileKey),
      {
        sourceKey: host.sourceKey,
        coords: context.coords,
        retina: context.retina,
        coverage: context.coverage,
        offline: context.offline,
        now: Date.now(),
      },
    )
    switch (resolved.kind) {
      case 'hit':
        return this.showImage(
          el,
          objectUrlFor(resolved.tileKey, resolved.data, resolved.contentType),
          context.done,
        )
      case 'scaled':
        return this.showScaled(el, resolved, context.coords, context.done)
      case 'placeholder':
        return this.showPlaceholder(el, context.done)
      case 'miss':
        // a source already known to refuse fetches goes straight to the image
        if (sourceLacksCors(host.sourceKey)) {
          return this.showDirect(el, context.url, context.done)
        }
        return this.fetchNetwork(el, context.url, context.done)
    }
  }

  // the image, as Leaflet's own TileLayer would load it: for a server that
  // withholds CORS. Nothing is stored this way
  private showDirect(el: HTMLImageElement, url: string, done: DoneCallback) {
    el.addEventListener('load', () => done(null, el), { once: true })
    el.addEventListener('error', () => {
      this.options.offline.report('network-error')
      this.showPlaceholder(el, done)
    })
    el.src = url
  }

  private showImage(el: HTMLImageElement, url: string, done: DoneCallback) {
    el.addEventListener('load', () => done(null, el), { once: true })
    el.addEventListener('error', () =>
      done(new Error('the tile could not be decoded'), el),
    )
    el.src = url
  }

  // a parent tile, scaled into the child's place — as the img's background,
  // so every tile stays an img with Leaflet's tile blending
  private showScaled(
    el: HTMLImageElement,
    resolved: Extract<Resolved, { kind: 'scaled' }>,
    coords: TileCoords,
    done: DoneCallback,
  ) {
    const url = objectUrlFor(
      resolved.parentKey,
      resolved.data,
      resolved.contentType,
    )
    const image = new Image()
    image.onload = () => {
      const size = TILE_SIZE * 2 ** resolved.levels
      const offset = offsetInAncestor(coords, resolved.levels)
      el.style.backgroundImage = `url("${url}")`
      el.style.backgroundSize = `${size}px ${size}px`
      el.style.backgroundPosition = `${-offset.x}px ${-offset.y}px`
      el.classList.add('offline-tile-scaled')
      done(null, el)
    }
    image.onerror = () => this.showPlaceholder(el, done)
    image.src = url
  }

  private showPlaceholder(el: HTMLImageElement, done: DoneCallback) {
    el.classList.add('offline-tile-missing')
    done(null, el)
  }

  private async fetchNetwork(
    el: HTMLImageElement,
    url: string,
    done: DoneCallback,
  ) {
    const host = this.options.offline
    const controller = new AbortController()
    this.aborts.set(el, controller)
    try {
      const response = await host.scheduler.fetch(url, {
        timeoutMs: host.timeoutMs(),
        signal: controller.signal,
        priority: 'low',
      })
      // the tile left the map while its request ran: Leaflet forgot it
      if (controller.signal.aborted) return
      if (!response.ok) {
        // a status response proves reachability
        host.report('status')
        return this.showPlaceholder(el, done)
      }
      const blob = await response.blob()
      if (controller.signal.aborted) return
      const objectUrl = URL.createObjectURL(blob)
      this.objectUrls.set(el, objectUrl)
      host.report('ok')
      this.showImage(el, objectUrl, done)
    } catch (error) {
      const kind = classifyFetchError(error)
      if (kind === 'abort') return
      if (kind === 'network-error') {
        // the server answered but the browser would not hand the answer over:
        // no CORS. Show the tile as an image instead, as it was before the
        // offline maps, and spare the next tiles the refused request
        markSourceLackingCors(host.sourceKey)
        return this.showDirect(el, url, done)
      }
      host.report(kind)
      this.showPlaceholder(el, done)
    } finally {
      this.aborts.delete(el)
    }
  }
}
