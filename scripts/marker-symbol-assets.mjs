import { createHash } from 'node:crypto'
import { Children, isValidElement } from 'react'
import { IconBase } from 'react-icons'
import * as md from 'react-icons/md'
import { markerShardIndex } from '../src/modules/markerShardIndex.ts'

export const markerAssetDir = 'assets/marker-symbols'
const moduleId = 'virtual:marker-symbol-assets'

// A generated react-icons component returns an IconBase element. Take the
// tree before IconBase renders: size, colour, title and context stay dynamic.
function iconTree(element) {
  if (!isValidElement(element)) throw new Error('Expected an icon element')
  const { children, ...props } = element.props
  const child = Children.toArray(children).map(iconTree)
  if (element.type === IconBase) return { tag: 'svg', attr: props.attr, child }
  if (typeof element.type !== 'string') throw new Error('Unexpected icon node')
  return { tag: element.type, attr: props, child }
}

function generateAssets() {
  const files = new Map()
  function jsonUrl(label, data) {
    const source = JSON.stringify(data)
    const hash = createHash('sha256').update(source).digest('hex').slice(0, 16)
    const url = `/${markerAssetDir}/${label}-${hash}.json`
    files.set(url, source)
    return url
  }

  const names = Object.keys(md).sort()
  const shards = Array.from({ length: 64 }, () => ({}))
  for (const name of names) {
    shards[markerShardIndex(name, shards.length)][name] = iconTree(md[name]({}))
  }
  const urls = shards.map((shard, index) => jsonUrl(`shard-${index}`, shard))
  const catalog = jsonUrl('catalog', names)
  return {
    files,
    code: `export const markerShardUrls = ${JSON.stringify(urls)};
export const catalogUrl = ${JSON.stringify(catalog)};`,
  }
}

/** @returns {import('vite').Plugin} */
export function markerSymbolAssets() {
  let generated
  const assets = () => (generated ??= generateAssets())
  return {
    name: 'marker-symbol-assets',
    resolveId(id) {
      if (id === moduleId) return '\0' + id
    },
    load(id) {
      if (id === '\0' + moduleId) return assets().code
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0]
        if (!path?.startsWith(`/${markerAssetDir}/`)) return next()
        const source = assets().files.get(path)
        if (source === undefined) return next()
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        res.end(source)
      })
    },
    generateBundle() {
      for (const [url, source] of assets().files) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source })
      }
    },
  }
}
