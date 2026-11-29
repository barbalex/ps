import { useRef, useState } from 'react'

import type { RowDeleteResult } from './deleteRow.ts'

// the selection after a click on the row `id`: a shift-click toggles the
// range from `last` (the previously clicked row) to it, in list order
export const nextRowSelection = (
  selected: ReadonlySet<string>,
  rowIds: string[],
  id: string,
  last: string | null,
  shiftKey: boolean,
): ReadonlySet<string> => {
  const next = new Set(selected)
  const from = shiftKey && last !== null ? rowIds.indexOf(last) : -1
  const to = rowIds.indexOf(id)
  if (from >= 0 && to >= 0 && from !== to) {
    const select = !next.has(id)
    const [start, end] = from < to ? [from, to] : [to, from]
    for (const idInRange of rowIds.slice(start, end + 1)) {
      if (select) next.add(idInRange)
      else next.delete(idInRange)
    }
  } else if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

// Selection state of a list's rows for the desktop bulk delete (see
// components/shared/Row.tsx and components/ListHeader.tsx). deleteRows runs
// the given rows through the list's delete flow.
export const useRowSelection = (
  rowIds: string[],
  deleteRows: (rowIds: string[]) => Promise<RowDeleteResult>,
) => {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [isDeleting, setIsDeleting] = useState(false)
  const lastToggledRef = useRef<string | null>(null)

  // rows that left the list (deleted, filtered away) are no longer selected
  const live = new Set([...selected].filter((id) => rowIds.includes(id)))

  const clear = () => setSelected(new Set())

  // the selected rows collapse while the delete runs (Row's
  // isSelectionDeleting). a delete that deleted nothing (cascade confirm
  // canceled, permission denied) keeps the selection
  const deleteSelected = async () => {
    setIsDeleting(true)
    try {
      const result = await deleteRows([...live])
      if (result === 'deleted') clear()
    } finally {
      setIsDeleting(false)
    }
  }

  return {
    selected: live,
    count: live.size,
    allSelected: rowIds.length > 0 && live.size === rowIds.length,
    isDeleting,
    toggle: (id: string, shiftKey: boolean) => {
      setSelected(
        nextRowSelection(live, rowIds, id, lastToggledRef.current, shiftKey),
      )
      lastToggledRef.current = id
    },
    toggleAll: () => {
      if (live.size === rowIds.length) clear()
      else setSelected(new Set(rowIds))
    },
    deleteSelected,
    clear,
  }
}

export type RowSelection = ReturnType<typeof useRowSelection>
