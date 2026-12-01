import { expect, it } from 'vitest'

import { listableWmsLayers } from '../src/formsAndLists/wmsLayer/Form/CreateWmsService/getWmsCapabilitiesData.ts'

/**
 * What the layer dropdown offers of a WMS: every named layer that renders in
 * EPSG:4326, at any depth. The federal service lists 873 layers at the top
 * level and keeps 26 more — its orthophoto, the wildlife rest zones — inside
 * groups; the dropdown used to stop at the top level.
 */

type Layer = Parameters<typeof listableWmsLayers>[0]

const layer = (
  Name: string | null,
  in4326 = true,
  Layer?: Layer[],
): Layer => ({
  Name,
  Title: Name ?? undefined,
  CRS: in4326 ? ['EPSG:4326', 'EPSG:2056'] : ['EPSG:2056'],
  ...(Layer ? { Layer } : {}),
})

it('lists every named layer in EPSG:4326, at any depth, each once and in document order', () => {
  const root = layer(null, true, [
    layer('ch.swisstopo.swissimage', true, [
      layer('ch.swisstopo.images-spotimage'),
      layer('ch.swisstopo.images-swissimage'),
    ]),
    // a group wrapping a layer of the same name, as the federal service does
    layer('ch.bafu.bundesinventare-bln', true, [
      layer('ch.bafu.bundesinventare-bln'),
    ]),
    layer('only.in.lv95', false),
    layer(null),
    // five levels below the root are searched, a sixth is not
    layer('level.1', true, [
      layer('level.2', true, [
        layer('level.3', true, [
          layer('level.4', true, [
            layer('level.5', true, [layer('level.6')]),
          ]),
        ]),
      ]),
    ]),
  ])
  expect(listableWmsLayers(root).map((l) => l.Name)).toEqual([
    'ch.swisstopo.swissimage',
    'ch.swisstopo.images-spotimage',
    'ch.swisstopo.images-swissimage',
    'ch.bafu.bundesinventare-bln',
    'level.1',
    'level.2',
    'level.3',
    'level.4',
    'level.5',
  ])
})

it('keeps a group as the dropdown always listed it, not the child of its name', () => {
  const group = { ...layer('same', true, [layer('same')]), Title: 'the group' }
  const root = layer(null, true, [group])
  expect(listableWmsLayers(root).map((l) => l.Title)).toEqual(['the group'])
})

it('leaves out a layer that declares other coordinate systems than the parent', () => {
  const root = layer(null, true, [
    layer('group', true, [layer('child.in.lv95.only', false)]),
  ])
  expect(listableWmsLayers(root).map((l) => l.Name)).toEqual(['group'])
})

it('gives a layer without coordinate systems of its own those of its parent', () => {
  // a layer as Ticino's service declares them: no CRS anywhere below the root
  const bare = (Name: string | null, Layer?: Layer[]): Layer => ({
    Name,
    Title: Name ?? undefined,
    ...(Layer ? { Layer } : {}),
  })
  const root = bare(null, [
    bare('group', [bare('leaf.1'), bare('leaf.2')]),
    layer('group.in.lv95', false, [bare('leaf.inherits.lv95')]),
  ])
  expect(listableWmsLayers({ ...root, CRS: ['EPSG:4326'] }).map((l) => l.Name)).toEqual([
    'group',
    'leaf.1',
    'leaf.2',
  ])
  // and none of it where the service's own list has no EPSG:4326
  expect(listableWmsLayers({ ...root, CRS: ['EPSG:2056'] })).toEqual([])
})

it('offers nothing of a missing or empty document', () => {
  expect(listableWmsLayers(undefined)).toEqual([])
  expect(listableWmsLayers(layer(null))).toEqual([])
})
