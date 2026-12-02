/** Unsigned FNV-1a over the ASCII react-icons export name. */
export function markerShardIndex(name: string, shardCount: number): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193)
  }
  return (hash >>> 0) % shardCount
}
