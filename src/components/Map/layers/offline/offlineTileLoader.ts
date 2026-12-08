// What an offline tile layer shows for one tile, whatever builds its urls —
// a tile template (OfflineTileLayer) or WMS requests (OfflineWMSTileLayer).
// The device first, online or not: a stored tile is shown from the device;
// offline, a tile beyond the downloaded level is scaled up from its nearest
// stored parent, and one that is not there gets a hatched placeholder.
// Network requests go through the scheduler (capped, with a timeout) and
// their outcomes feed the connection state (offline-maps-proposal.md,
// "Serving"). A server that refuses to be read (no CORS) is shown the way
// Leaflet always showed it, as an image: it renders as before, it just
// cannot be downloaded.
//
// A layer whose pictures change (WMS: parcels, protection zones) takes the
// server first while online — a downloaded tile would freeze at download
// time — and the device answers where the server does not
// (offline-maps-wms-wfs-proposal.md, D2).

import type { DoneCallback } from 'leaflet'

import {
  markSourceLackingCors,
  sourceLacksCors,
} from '../../../../modules/offlineMaps/cors.ts'
import { resolveOfflineTile } from '../../../../modules/offlineMaps/offlineTile.ts'
import type { ResolvedTile } from '../../../../modules/offlineMaps/offlineTile.ts'
import { objectUrlFor } from '../../../../modules/offlineMaps/objectUrls.ts'
import { classifyFetchError } from '../../../../modules/offlineMaps/requestScheduler.ts'
import {
  offsetInAncestor,
  TILE_SIZE,
  type TileCoords,
} from '../../../../modules/offlineMaps/tileMath.ts'
import { isRetina } from '../../../../modules/offlineMaps/tileKeys.ts'
import { readImage } from '../../../../modules/offlineMaps/tileImage.ts'
import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'
import {
  fetchWmsTile,
  type WmsConfig,
} from '../../../../modules/offlineMaps/wms.ts'

export type OfflineTileLoaderOptions = {
  wms?: WmsConfig
  // while online, ask the server first and let the device answer where the
  // server does not — for layers whose pictures change
  networkFirst?: boolean
}

// what a server answered instead of a tile, handed to the layer's tileerror
// handler with the error: a WMS exception report (status 200 and xml), or a
// status. Read here, from the answer the loader already has
export type TileFailure = Error & { body?: string; status?: number }

export const tileFailureOf = (error: unknown): TileFailure | null =>
  error instanceof Error ? (error as TileFailure) : null

const failure = (detail: { body?: string; status?: number }): TileFailure =>
  Object.assign(
    new Error('the server answered no tile'),
    Object.fromEntries(Object.entries(detail).filter(([, value]) => value)),
  )

type Context = {
  coords: TileCoords
  url: string
  done: DoneCallback
}

export class OfflineTileLoader {
  private aborts = new Map<HTMLElement, AbortController>()
  private objectUrls = new Map<HTMLElement, string>()
  // the load in charge of an element, to run it again in place
  private loads = new Map<HTMLElement, () => void>()

  constructor(
    private host: OfflineTileHost,
    private options: OfflineTileLoaderOptions = {},
  ) {}

  load(el: HTMLImageElement, context: Context) {
    const run = () => void this.run(el, context)
    this.loads.set(el, run)
    run()
  }

  // runs the load of a tile again — a WMS layer does so once before it
  // reports the tile as failed. False when the layer let go of the tile
  retry(el: HTMLElement): boolean {
    const run = this.loads.get(el)
    if (!run) return false
    run()
    return true
  }

  // a tile left the layer: its request is stopped, its object url given back
  forget(el?: HTMLElement) {
    if (!el) return
    this.aborts.get(el)?.abort()
    this.aborts.delete(el)
    this.revoke(el)
    this.loads.delete(el)
  }

  private revoke(el: HTMLElement) {
    const url = this.objectUrls.get(el)
    if (url) URL.revokeObjectURL(url)
    this.objectUrls.delete(el)
  }

  private async run(el: HTMLImageElement, context: Context) {
    // a tile shown before, in an earlier attempt: its request is stopped
    this.aborts.get(el)?.abort()
    this.aborts.delete(el)
    el.classList.remove('offline-tile-missing')
    el.style.backgroundImage = ''
    el.classList.remove('offline-tile-scaled')
    this.revoke(el)
    // the state as it is now: a tile asked for before a change may still
    // load the old way, the redraw that follows asks for it again
    const state = this.host.state()
    // a layer whose pictures change takes the server first only while
    // online; unstable, the device comes first as for every layer
    if (this.options.networkFirst && state === 'online') {
      return this.serverFirst(el, context)
    }
    return this.deviceFirst(el, context, state === 'offline')
  }

  private resolve(coords: TileCoords, offline: boolean) {
    const host = this.host
    return resolveOfflineTile((tileKey) => host.store().getTile(tileKey), {
      sourceKey: host.sourceKey,
      coords,
      retina: isRetina(),
      coverage: host.coverage(),
      offline,
      now: Date.now(),
    })
  }

  private async deviceFirst(
    el: HTMLImageElement,
    context: Context,
    offline: boolean,
  ) {
    const resolved = await this.resolve(context.coords, offline)
    if (!this.loads.has(el)) return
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
        if (sourceLacksCors(this.host.sourceKey)) {
          return this.showDirect(el, context, () =>
            this.showPlaceholder(el, context.done),
          )
        }
        return this.fetchNetwork(el, context, () =>
          this.showPlaceholder(el, context.done),
        )
    }
  }

  // online: the server first. Where it does not answer — a timeout, no
  // connection — the device does, as offline, and nothing is reported: a
  // lost connection is the connection state's to tell, not a failed tile
  private serverFirst(el: HTMLImageElement, context: Context) {
    const fallback = (failed?: TileFailure) =>
      this.deviceFallback(el, context, failed)
    if (sourceLacksCors(this.host.sourceKey)) {
      return this.showDirect(el, context, () => fallback(this.unserved()))
    }
    return this.fetchNetwork(el, context, fallback)
  }

  // an image that did not load while online is the server's doing: a tile to
  // report. Not online it is the connection's
  private unserved(): TileFailure | undefined {
    return this.host.state() === 'online' ? failure({}) : undefined
  }

  // a stored tile, else a scaled parent, else the placeholder — with the
  // failure when the server's answer was one
  private async deviceFallback(
    el: HTMLImageElement,
    context: Context,
    failed?: TileFailure,
  ) {
    const resolved = await this.resolve(context.coords, true)
    if (!this.loads.has(el)) return
    const done: DoneCallback =
      failed ?
        (error, tile) => context.done(error ?? failed, tile)
      : context.done
    switch (resolved.kind) {
      case 'hit':
        return this.showImage(
          el,
          objectUrlFor(resolved.tileKey, resolved.data, resolved.contentType),
          done,
        )
      case 'scaled':
        return this.showScaled(el, resolved, context.coords, done)
      default:
        return this.showPlaceholder(el, done)
    }
  }

  // the image, as Leaflet's own TileLayer would load it: for a server that
  // withholds CORS. Nothing is stored this way
  private showDirect(
    el: HTMLImageElement,
    context: Context,
    onImageError: () => void,
  ) {
    el.addEventListener(
      'load',
      () => {
        if (this.loads.has(el)) context.done(null, el)
      },
      { once: true },
    )
    el.addEventListener(
      'error',
      () => {
        if (!this.loads.has(el)) return
        this.host.report('network-error')
        onImageError()
      },
      { once: true },
    )
    el.src = context.url
  }

  private showImage(el: HTMLImageElement, url: string, done: DoneCallback) {
    el.addEventListener(
      'load',
      () => {
        if (this.loads.has(el)) done(null, el)
      },
      { once: true },
    )
    el.addEventListener(
      'error',
      () => {
        if (this.loads.has(el))
          done(new Error('the tile could not be decoded'), el)
      },
      { once: true },
    )
    el.src = url
  }

  // a parent tile, scaled into the child's place — as the img's background,
  // so every tile stays an img with Leaflet's tile blending
  private showScaled(
    el: HTMLImageElement,
    resolved: Extract<ResolvedTile, { kind: 'scaled' }>,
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
      if (!this.loads.has(el)) return
      const size = TILE_SIZE * 2 ** resolved.levels
      const offset = offsetInAncestor(coords, resolved.levels)
      el.style.backgroundImage = `url("${url}")`
      el.style.backgroundSize = `${size}px ${size}px`
      el.style.backgroundPosition = `${-offset.x}px ${-offset.y}px`
      el.classList.add('offline-tile-scaled')
      done(null, el)
    }
    image.onerror = () => {
      if (this.loads.has(el)) this.showPlaceholder(el, done)
    }
    image.src = url
  }

  private showPlaceholder(el: HTMLImageElement, done: DoneCallback) {
    el.classList.add('offline-tile-missing')
    done(null, el)
  }

  // asks the server for the tile and shows it. `failed` takes over where the
  // request did not lead to a picture
  private async fetchNetwork(
    el: HTMLImageElement,
    context: Context,
    failed: (failure?: TileFailure) => void,
  ) {
    const host = this.host
    const controller = new AbortController()
    this.aborts.set(el, controller)
    try {
      const options = {
        timeoutMs: host.timeoutMs(),
        signal: controller.signal,
        priority: 'low',
      } as const
      const response =
        this.options.wms ?
          await fetchWmsTile(
            this.options.wms,
            context.coords,
            host.scheduler,
            options,
            (url) => {
              context.url = url
              el.dataset.tileUrl = url
            },
          )
        : await host.scheduler.fetch(context.url, options)
      // the tile left the map while its request ran: Leaflet forgot it
      if (controller.signal.aborted) return
      if (!response.ok) {
        // a status response proves reachability
        host.report('status')
        return failed(failure({ status: response.status }))
      }
      if (!this.options.networkFirst) {
        const blob = await response.blob()
        if (controller.signal.aborted) return
        this.showFetched(
          el,
          new Blob([blob], { type: blob.type }),
          context.done,
        )
        return
      }
      // a WMS answers an exception report with status 200, and labels a
      // picture application/octet-stream: the bytes tell them apart
      const image = await readImage(response)
      if (controller.signal.aborted) return
      if (!image || image.kind !== 'image') {
        return failed(failure({ body: image?.text }))
      }
      host.report('ok')
      this.showFetched(
        el,
        new Blob([image.data], { type: image.contentType }),
        context.done,
      )
    } catch (error) {
      const kind = classifyFetchError(error)
      if (kind === 'abort') return
      if (kind === 'network-error') {
        // the server answered but the browser would not hand the answer over:
        // no CORS. Show the tile as an image instead, as it was before the
        // offline maps, and spare the next tiles the refused request
        markSourceLackingCors(host.sourceKey)
        return this.showDirect(el, context, () => failed(this.unserved()))
      }
      host.report(kind)
      failed()
    } finally {
      this.aborts.delete(el)
    }
  }

  private showFetched(el: HTMLImageElement, blob: Blob, done: DoneCallback) {
    const objectUrl = URL.createObjectURL(blob)
    this.objectUrls.set(el, objectUrl)
    this.host.report('ok')
    this.showImage(el, objectUrl, done)
  }
}
