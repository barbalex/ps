import { atom } from 'jotai'

import {
  choosingGeometryAtom,
  editingActionGeometryAtom,
  editingCheckGeometryAtom,
  editingPlaceGeometryAtom,
  editingProjectGeometryAtom,
  mapInfoAtom,
} from '../store.ts'

export type MapCreation = {
  table: 'place' | 'check' | 'action'
  level: number
  projectId: string
  subprojectId: string
  placeId: string | null
  layerLabel: string
  // when started from the layer of a table view: the new row gets the
  // values the view filters for, so that it is one of its rows
  tableViewId?: string | null
}

const draftAtom = atom<MapCreation | null>(null)
export const mapCreationAtom = atom(
  (get) => get(draftAtom),
  (_get, set, draft: MapCreation | null) => {
    if (draft) {
      set(choosingGeometryAtom, false)
      set(editingProjectGeometryAtom, null)
      set(editingPlaceGeometryAtom, null)
      set(editingCheckGeometryAtom, null)
      set(editingActionGeometryAtom, null)
      set(mapInfoAtom, null)
    }
    set(draftAtom, draft)
  },
)
