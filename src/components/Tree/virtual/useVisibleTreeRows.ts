import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { treeOpenNodesSetAtom } from '../../../store.ts'
import { treeRegisteredRowsAtom, treeRootRowsAtom } from './atoms.ts'
import { treeConfigs } from './treeConfigs.tsx'
import type { TreeRegisteredRow } from './types.ts'
import type {
  ValidationCounts,
  ValidationMark,
} from '../../../modules/validationAccess.ts'

export interface TreeRow {
  key: string
  row: TreeRegisteredRow
  isOpen: boolean
}

// The parent's list query stays live while the row is visible, so its
// validation state wins over a registration made before the row collapsed.
const validationFromList = (
  nav: Record<string, unknown>,
): Pick<TreeRegisteredRow, 'validationMark' | 'validationCounts'> => ({
  ...('validation_mark' in nav && {
    validationMark: nav.validation_mark as ValidationMark,
  }),
  ...('validation_counts' in nav && {
    validationCounts: nav.validation_counts as ValidationCounts,
  }),
})

/**
 * Flattens the visible tree into a row array for the virtualizer:
 * root rows in registration order, then children of open rows.
 * A child row is looked up by JSON([...parent.ownArray, nav.id]) - the same
 * url segment the child Registrar's ownArray is built from.
 */
export const useVisibleTreeRows = () => {
  const rootRows = useAtomValue(treeRootRowsAtom)
  const registeredRows = useAtomValue(treeRegisteredRowsAtom)
  const openNodesSet = useAtomValue(treeOpenNodesSetAtom)

  const rows = useMemo(() => {
    const rows: TreeRow[] = []
    const visited = new Set<string>()

    const visit = (row: TreeRegisteredRow) => {
      // guard against (stale) registration cycles
      if (visited.has(row.key)) return
      visited.add(row.key)
      const isOpen = openNodesSet.has(row.ownArray.join('/'))
      rows.push({ key: row.key, row, isOpen })
      if (!isOpen) return
      for (const child of row.children ?? []) {
        const nav = (child.nav ?? {}) as Record<string, unknown> & {
          id?: string
          label?: unknown
        }
        if (!nav.id) continue
        // nav ids can be multi-segment ('table-views/<id>/checks')
        const childOwnArray = [
          ...row.ownArray,
          ...String(nav.id).split('/').filter(Boolean),
        ]
        const childKey = JSON.stringify(childOwnArray)
        const registered = registeredRows.get(childKey)
        if (registered) {
          // The view query owns the row label, including once its details
          // have been opened and registered separately.
          const viewLabel =
            (
              child.params.tableViewId &&
              (child.type === 'check' || child.type === 'action')
            ) ?
              nav.label
            : null
          visit({
            ...registered,
            ...(typeof viewLabel === 'string' && { label: viewLabel }),
            ...validationFromList(nav),
          })
          continue
        }
        // not registered (yet): render the row straight from the parent's
        // nav data - like the old components did for closed rows. Its
        // Registrar (and its queries) only mounts once the row is open
        const config = treeConfigs[child.type]
        const synthesized: TreeRegisteredRow = {
          key: childKey,
          ownArray: childOwnArray,
          label: (nav.label as string) ?? nav.id,
          level: child.level,
          to: `/${childOwnArray.join('/')}`,
          childrenCount: config?.children ? (config.childrenCount ?? 1) : 0,
          descriptor: child,
          ...validationFromList(nav),
        }
        visit(synthesized)
      }
    }

    for (const rootRow of rootRows.values()) visit(rootRow)

    return rows
  }, [rootRows, registeredRows, openNodesSet])

  return rows
}
