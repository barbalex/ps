// For one source with nested tile sets, their union at each zoom is the
// largest set. Return only the additional tiles for each part of a pair.
export const nestedTileCounts = () => {
  const seen = new Map<string, number[]>()
  return (source: string, z: number, count: number) => {
    let levels = seen.get(source)
    if (!levels) seen.set(source, (levels = []))
    const previous = levels[z] ?? 0
    levels[z] = Math.max(previous, count)
    return levels[z] - previous
  }
}
