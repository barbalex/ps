import {
  useMemo,
  useCallback,
  useRef,
  useState,
  useEffect,
  Children,
  Fragment,
  isValidElement,
  cloneElement,
} from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Menu: FluentMenu,
  MenuPopover,
  MenuTrigger,
  MenuList,
  Tooltip: FluentTooltip,
} = fluentUiReactComponents
// Menu is passed a className and Tooltip omits the (a11y) relationship prop.
// Both are type-only bridges; the runtime props are passed on unchanged.
const Menu = FluentMenu as unknown as (
  props: React.ComponentProps<typeof FluentMenu> & { className?: string },
) => React.ReactElement
const Tooltip = FluentTooltip as unknown as (
  props: Omit<React.ComponentProps<typeof FluentTooltip>, 'relationship'> & {
    relationship?: React.ComponentProps<typeof FluentTooltip>['relationship']
  },
) => React.ReactElement
import { FaBars } from 'react-icons/fa6'
import { useDebouncedCallback } from 'use-debounce'
import { useBeforeunload } from '../../modules/useBeforeunload.ts'

import globalStyles from '../../styles.module.css'
import styles from './index.module.css'

// TODO: check if still used
export const buttonWidth = 32
const buttonGap = 5
const moreButtonReservedWidth = buttonWidth + buttonGap

// a child of the MenuBar: a button-like element that may pass a width
type MenuChild = React.ReactElement<{
  width?: number
  inmenu?: string
}>

type Props = {
  children: React.ReactNode
  // enable the parent to force rerenders
  rerenderer?: React.ReactNode
  // files pass in titleComponent and its width
  titleComponent?: React.ReactNode
  titleComponentWidth?: number
  // top menu bar has no margin between menus, others do
  // and that needs to be compensated for
  addMargin?: boolean
  // top header should not draw separator borders around menu bar
  showBorder?: boolean
  // top header should not force menu bar to grow and push sibling controls away
  grow?: boolean
  // begin collapsing slightly before touching neighboring title/content
  collapseOffset?: number
  // which end gives way to the hamburger first when space runs out:
  // 'right' (default) overflows the rightmost menus, 'left' the leftmost —
  // pass 'left' when the most used menus sit at the right end (e.g. FormMenu)
  collapseFrom?: 'left' | 'right'
}

// possible improvement:
// add refs in here to measure their widths
export const MenuBar = ({
  children,
  // enable the parent to force rerenders
  rerenderer,
  // files pass in titleComponent and its width
  titleComponent,
  titleComponentWidth,
  // top menu bar has no margin between menus, others do
  // and that needs to be compensated for
  addMargin = true,
  // top header should not draw separator borders around menu bar
  showBorder = true,
  // top header should not force menu bar to grow and push sibling controls away
  grow = true,
  // begin collapsing slightly before touching neighboring title/content
  collapseOffset = 0,
  collapseFrom = 'right',
}: Props) => {
  const isTopHeaderVariant = !showBorder && !grow

  // Keys follow each child's place in the nested fragments, which
  // Children.toArray keeps for empty slots too: a child appearing or
  // disappearing does not shift its siblings' keys, so they are not
  // remounted (and do not reload their data)
  const flattenChildren = useCallback((nodes: React.ReactNode) => {
    const flattened: MenuChild[] = []

    const walk = (input: React.ReactNode, path: string) => {
      for (const child of Children.toArray(input)) {
        if (!isValidElement(child)) continue
        const key = `${path}${child.key ?? ''}`
        if (child.type === Fragment) {
          walk(
            (child.props as { children?: React.ReactNode }).children,
            `${key}/`,
          )
          continue
        }
        flattened.push(cloneElement(child as MenuChild, { key }))
      }
    }

    walk(nodes, '')
    return flattened
  }, [])

  const getChildBaseWidth = useCallback(
    (child: MenuChild) =>
      child.props.width
        ? addMargin
          ? child.props.width + 12
          : child.props.width
        : buttonWidth,
    [addMargin],
  )

  const { visibleChildren, widths } = useMemo(() => {
    const visibleChildren = flattenChildren(children)
    const widths = visibleChildren.map((c) => getChildBaseWidth(c))
    return { visibleChildren, widths }
  }, [children, flattenChildren, getChildBaseWidth])

  const requiredButtonsWidth = useMemo(() => {
    const buttonsGapWidth = Math.max(visibleChildren.length - 1, 0) * buttonGap
    return (
      (widths ? widths.reduce((acc, w) => acc + w, 0) : 0) + buttonsGapWidth
    )
  }, [visibleChildren.length, widths])

  const outerContainerRef = useRef<HTMLDivElement | null>(null)
  const outerContainerWidth = outerContainerRef.current?.clientWidth
  const previousMeasurementTimeRef = useRef(0)

  const [buttons, setButtons] = useState<MenuChild[]>([])
  const [menus, setMenus] = useState<MenuChild[]>([])

  const setLayout = useCallback(
    (nextButtons: MenuChild[], nextMenus: MenuChild[]) => {
      // We clone children into two different render contexts (inline buttons and overflow menu).
      // Prefixing the structural keys keeps identities stable and avoids duplicate-key warnings.
      setButtons(
        nextButtons.map((child) =>
          cloneElement(child, { key: `button-${child.key ?? 'nokey'}` }),
        ),
      )
      setMenus(
        nextMenus.map((child) =>
          cloneElement(child, {
            key: `menu-${child.key ?? 'nokey'}`,
            inmenu: 'true',
          }),
        ),
      )
    },
    [],
  )

  const splitChildren = useCallback(
    (availableWidth: number) => {
      const nextButtons: MenuChild[] = []
      const nextMenus: MenuChild[] = []
      let widthSum = 0

      // fill from the end that should stay visible, then restore visual order
      const childrenInFillOrder =
        collapseFrom === 'left'
          ? [...visibleChildren].reverse()
          : visibleChildren

      for (const child of childrenInFillOrder) {
        const width = getChildBaseWidth(child)
        const widthWithGap = width + (nextButtons.length > 0 ? buttonGap : 0)

        if (widthSum + widthWithGap > availableWidth) {
          nextMenus.push(child)
          continue
        }

        nextButtons.push(child)
        widthSum += widthWithGap
      }

      if (collapseFrom === 'left') {
        nextButtons.reverse()
        nextMenus.reverse()
      }

      return { nextButtons, nextMenus }
    },
    [getChildBaseWidth, visibleChildren, collapseFrom],
  )

  // this was quite some work to get right
  // overflowing should only be changed as rarely as possible to prevent unnecessary rerenders
  const checkOverflow = () => {
    if (!outerContainerRef.current) return

    const containerWidth = outerContainerRef.current?.clientWidth

    const titleWidth = titleComponentWidth ?? 0
    const spaceForButtonsAndMenus = Math.max(
      containerWidth - titleWidth - collapseOffset,
      0,
    )
    const buttonsGapWidth = Math.max(visibleChildren.length - 1, 0) * buttonGap
    const widthOfAllPassedInButtons =
      (widths ? widths.reduce((acc, w) => acc + w, 0) : 0) + buttonsGapWidth
    const needMenu = widthOfAllPassedInButtons > spaceForButtonsAndMenus

    if (!needMenu) {
      setLayout(visibleChildren, [])
      return
    }

    const spaceForButtons = Math.max(
      spaceForButtonsAndMenus - moreButtonReservedWidth,
      0,
    )
    const { nextButtons, nextMenus } = splitChildren(spaceForButtons)

    if (nextMenus.length === 1) {
      if (nextButtons.length === 0) {
        // A hamburger with one item is worse UX than showing the single action directly.
        setLayout(nextMenus, [])
        return
      }

      // Keep at least two actions in the overflow menu so the hamburger is meaningful.
      // Move the visible button adjacent to the hamburger so it stays next to
      // the collapsed actions it borders and the popover keeps visual order.
      if (collapseFrom === 'left') {
        // hamburger renders left of the buttons → first button is adjacent
        const [adjacentButton, ...adjustedButtons] = nextButtons
        const adjustedMenus = [...nextMenus, adjacentButton]
        setLayout(adjustedButtons, adjustedMenus)
        return
      }
      const adjustedButtons = nextButtons.slice(0, -1)
      const adjustedMenus = [nextButtons.at(-1), ...nextMenus].filter(
        Boolean,
      ) as MenuChild[]
      setLayout(adjustedButtons, adjustedMenus)
      return
    }

    setLayout(nextButtons, nextMenus)
    // console.log('MenuBar.checkOverflow', {
    //   widths,
    //   visibleChildren,
    //   needMenu,
    //   spaceForButtonsAndMenus,
    //   containerWidth,
    //   titleWidth,
    //   spaceForButtons,
    //   newButtons,
    //   newMenus,
    // })
  }

  const checkOverflowDebounced = useDebouncedCallback(checkOverflow, 300, {
    leading: false,
    trailing: true,
    maxWait: 500,
  })

  useEffect(() => {
    // check overflow when rerenderer changes
    // Example: file preview (any action that changes the menus passed in)
    checkOverflow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rerenderer, visibleChildren, collapseOffset, setLayout, splitChildren])

  // set up a resize observer for the container
  const observer = useMemo(
    () =>
      new ResizeObserver((entries) => {
        // there is only a single entry...
        for (const entry of entries) {
          const width = entry.contentRect.width

          // only go on if enough time has past since the last measurement (prevent unnecessary rerenders)
          const currentTime = Date.now()
          const timeSinceLastMeasurement =
            currentTime - previousMeasurementTimeRef.current
          if (timeSinceLastMeasurement < 300) {
            // console.log('MenuBar.resizeObserver, not enough time has passed')
            return
          }

          // only go on if the width has changed enough (prevent unnecessary rerenders)
          // (this is why MenuBar observes with a raw ResizeObserver instead of
          // a size hook like useElementSize, which rerenders on every change)
          previousMeasurementTimeRef.current = currentTime
          const percentageChanged = Math.abs(
            ((width - previousWidthRef.current!) / width) * 100,
          )
          const shouldCheckOverflow = Math.abs(percentageChanged) > 1
          if (!shouldCheckOverflow) {
            // console.log('MenuBar.resizeObserver, not enough change')
            return
          }

          previousWidthRef.current = width
          // console.log('MenuBar.resizeObserver, calling checkOverflowDebounced')
          checkOverflowDebounced()
        }
      }),
    [checkOverflowDebounced],
  )

  useBeforeunload(() => {
    // console.log('MenuBar disconnecting resize observer')
    observer.disconnect()
  })

  const previousWidthRef = useRef<number | null>(null)
  useEffect(() => {
    if (!outerContainerRef.current) {
      // console.log('MenuBar.useEffect, no containerRef')
      return
    }

    observer.observe(outerContainerRef.current)
  }, [rerenderer, observer, outerContainerRef])

  // The folded children live inside this popover, which removes them when it
  // closes — including on a click in a nested popover of theirs (that counts
  // as outside). A dialog must therefore never belong to a folded child
  // itself: render it outside the bar (see UserDialogs and GlobalSearchDialog
  // in the header). A child's own button, clicked inside the popover, and a
  // nested menu that only calls back are fine.
  const hamburger =
    !!menus.length && (
      <Menu className="menubar-menu">
        <MenuTrigger>
          <Tooltip content="More Actions">
            <Button
              size="medium"
              icon={<FaBars />}
              className={`${styles.button} ${isTopHeaderVariant ? styles.topHeaderHamburgerButton : ''}`}
            />
          </Tooltip>
        </MenuTrigger>
        <MenuPopover className={styles.menuPopover}>
          <MenuList
            // GOAL: close menu on click on menu item
            // TODO: prevents more menu opening on very narrow screens
            className={`${styles.menuContent} menubar-more-menus`}
          >
            {menus}
          </MenuList>
        </MenuPopover>
      </Menu>
    )

  return (
    <div
      ref={outerContainerRef}
      style={
        !grow
          ? ({
              flexBasis: `${requiredButtonsWidth}px`,
              width: `${requiredButtonsWidth}px`,
              maxWidth: '100%',
            } as React.CSSProperties)
          : undefined
      }
      className={`${styles.measuredOuterContainer} ${!showBorder ? styles.noBorder : ''} ${!grow ? styles.noGrow : ''}`}
    >
      {titleComponent}
      <div
        style={
          {
            '--menu-max-width': `${Math.abs(outerContainerWidth ?? 0) - (titleComponentWidth ?? 0)}px`,
            '--menu-required-width': `${requiredButtonsWidth}px`,
          } as React.CSSProperties
        }
        className={`${styles.stylingContainer} ${styles.stylingContainerSized}`}
      >
        {/* collapseFrom='left' renders the hamburger left of the buttons,
            where the collapsed actions used to sit */}
        {collapseFrom === 'left' && hamburger}
        <div className={globalStyles.controls}>{buttons}</div>
        {collapseFrom !== 'left' && hamburger}
      </div>
    </div>
  )
}
