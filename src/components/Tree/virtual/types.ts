import type { ReactNode } from 'react'

import type {
  ValidationCounts,
  ValidationMark,
} from '../../../modules/validationAccess.ts'

/**
 * ordered child descriptor, registered by a Registrar
 */
export interface TreeChild {
  // identifies the child within its parent (nav.id or index)
  orderKey: string
  // node type, key into treeConfigs
  type: string
  // params for the type's hook
  params: Record<string, unknown>
  // nav object from the parent's navs (label, id, counts...)
  nav?: Record<string, unknown>
  level: number
}

/**
 * a registered tree row. Live state (isOpen, isActive, isInActiveNodeArray)
 * is derived in the walker/renderer from treeOpenNodesAtom and the url,
 * NOT stored here - registrations can be stale while a row is outside
 * the virtualized window
 */
export interface TreeRegisteredRow {
  // JSON.stringify(ownArray) - unique row identity
  key: string
  ownArray: string[]
  isRoot?: boolean
  label: ReactNode
  level: number
  to: string
  toParams?: Record<string, string>
  id?: string
  childrenCount: number
  siblingType?: 'editing'
  // data, not elements: the row renderer draws the validation icons
  validationMark?: ValidationMark
  validationCounts?: ValidationCounts
  children?: TreeChild[]
  // this row's own descriptor, to lazily mount its Registrar when open
  descriptor?: TreeChild
}

export interface NavDataLike {
  // can contain undefined while the row's own data is still loading
  ownArray: (string | undefined)[]
  label: ReactNode
  ownUrl: string
  navs?: Record<string, unknown>[]
  notFound?: boolean
  // marker, not an element: the row renderer materializes it
  // (elements would break the deep-equal registration guard)
  siblingType?: 'editing'
  validationMark?: ValidationMark
  validationCounts?: ValidationCounts
}

/**
 * per node type: how to run its navData hook and how to build
 * its ordered children descriptors
 */
export interface TreeNodeConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  hook: (params: any, nav: any) => NavDataLike
  isRoot?: boolean
  // hint shown on closed rows (chevron) - the exact count only matters
  // once the row is open and registered. Ported from the old components'
  // hardcoded childrenCount props
  childrenCount?: number
  children?: (ctx: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    params: any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    nav: any
    navData: NavDataLike
    // this row's level (from its descriptor)
    level: number
  }) => TreeChild[]
}
