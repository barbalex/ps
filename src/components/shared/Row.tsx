import { useNavigate } from '@tanstack/react-router'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Checkbox } = fluentUiReactComponents
import { useAtomValue } from 'jotai'
import { useContext, useRef, useState } from 'react'
import { FaTrash } from 'react-icons/fa'
import { useIntl } from 'react-intl'

import { MapInfoNavigation } from '../../modules/mapInfoFormContext.ts'
import { isDesktopViewAtom } from '../../store.ts'
import type {
  ValidationCounts,
  ValidationMark,
} from '../../modules/validationAccess.ts'
import { TooltipButton } from './TooltipButton.tsx'
import { ValidationMarks } from './ValidationMarks.tsx'
import styles from './Row.module.css'

// Desktop-only controls, each in its own column of the row (a desktop has no
// swipe): the bin deletes the row like one, the checkbox selects it for the
// list's bulk delete — a shift-click selects the range from the last clicked
// row. Both fade in when the row is hovered or focused (see Row.module.css).
// They are components of their own so rows without them carry no extra hooks.

const Bin: React.FC<{ onDelete: () => void }> = ({ onDelete }) => {
  const isDesktopView = useAtomValue(isDesktopViewAtom)
  const { formatMessage } = useIntl()
  if (!isDesktopView) return null
  return (
    <div className={styles.control}>
      <TooltipButton
        icon={<FaTrash />}
        label={formatMessage({ id: 'Zv6sNt', defaultMessage: 'löschen' })}
        onClick={onDelete}
      />
    </div>
  )
}

const SelectBox: React.FC<{
  isSelected: boolean
  onSelect: (shiftKey: boolean) => void
}> = ({ isSelected, onSelect }) => {
  const isDesktopView = useAtomValue(isDesktopViewAtom)
  const { formatMessage } = useIntl()
  if (!isDesktopView) return null
  return (
    <div className={styles.control}>
      <Checkbox
        className={isSelected ? styles.controlSelected : undefined}
        checked={isSelected}
        // click, not change: it carries the shift key for range selection
        onClick={(event) => onSelect(event.shiftKey)}
        aria-label={formatMessage({ id: 'rowSelect', defaultMessage: 'Auswählen' })}
      />
    </div>
  )
}

type Props = {
  // can be an element (e.g. observations' Absenz badge next to the label)
  label: React.ReactNode
  to: string
  onClick?: () => void
  imgSrc?: string
  imgPlaceholder?: React.ReactNode
  lastHasImages?: boolean
  onDelete?: () => void | Promise<unknown>
  // desktop bulk delete (see modules/useRowSelection.ts): the row gets a
  // checkbox that selects it and collapses while the selection is deleted
  isSelected?: boolean
  onSelect?: (shiftKey: boolean) => void
  isSelectionDeleting?: boolean
  isActive?: boolean
  validationMark?: ValidationMark
  validationCounts?: ValidationCounts
}

export const Row = ({
  label,
  to,
  onClick,
  imgSrc,
  imgPlaceholder,
  lastHasImages = false,
  onDelete,
  isSelected = false,
  onSelect,
  isSelectionDeleting = false,
  isActive = false,
  validationMark,
  validationCounts,
}: Props) => {
  const navigate = useNavigate()
  const mapForm = useContext(MapInfoNavigation)
  const [swipeOffset, setSwipeOffset] = useState(0)
  const [isSwiping, setIsSwiping] = useState(false)
  const [isDeletingSelf, setIsDeletingSelf] = useState(false)
  const [rowWidth, setRowWidth] = useState(0)
  const startXRef = useRef(0)
  const rowRef = useRef<HTMLDivElement>(null)
  // touchmove updates are deferred by react (continuous event), so the
  // release decision must read the offset from here, not from state —
  // otherwise touchend can see a stale offset and miss the threshold
  const swipeOffsetRef = useRef(0)

  const onClickLabel = () => {
    // when used in map drawer, we don't want to navigate
    if (onClick) return onClick()

    navigate({ to, ...(mapForm && { search: true }) })
  }

  const onClickImg = () => navigate({ to: `${to}/preview`, ...(mapForm && { search: true }) })

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!onDelete) return
    startXRef.current = e.touches[0].clientX
    swipeOffsetRef.current = 0
    setRowWidth(rowRef.current?.offsetWidth || 0)
    setIsSwiping(true)
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!onDelete || !isSwiping) return
    const currentX = e.touches[0].clientX
    const diff = currentX - startXRef.current

    // Only allow right swipe
    const offset = diff > 0 ? diff : 0
    swipeOffsetRef.current = offset
    setSwipeOffset(offset)
  }

  // the swipe release past the threshold (red bin) and the desktop bin
  // share this: gmail-style delete — the row collapses (rows below slide
  // up, the bin gets squished) and the live query removes it once the
  // delete lands. if the delete does not land (e.g. permission denied and
  // reverted, or the cascade confirm canceled), the promise settling
  // slides the row back open.
  const triggerDelete = () => {
    if (!onDelete) return
    setIsDeletingSelf(true)
    Promise.resolve(onDelete()).finally(() => {
      setIsDeletingSelf(false)
      setSwipeOffset(0)
    })
  }

  const handleTouchEnd = () => {
    setIsSwiping(false)
    if (!onDelete) return

    // released past the threshold (red bin): delete
    const swipePercentage = (swipeOffsetRef.current / rowWidth) * 100
    if (swipePercentage >= 30) return triggerDelete()
    // released before the threshold: nothing deleted, the row slides back
    // to the resting position
    setSwipeOffset(0)
  }

  // e.g. the browser took over the gesture for vertical scrolling —
  // without resetting, the row stays stuck half-swiped
  const handleTouchCancel = () => {
    setIsSwiping(false)
    swipeOffsetRef.current = 0
    setSwipeOffset(0)
  }

  const swipePercentage = rowWidth > 0 ? (swipeOffset / rowWidth) * 100 : 0
  const isOverThreshold = swipePercentage >= 30
  // collapsed while its own delete runs, or while the list's bulk delete
  // runs and the row is part of the selection
  const isDeleting = isDeletingSelf || (isSelectionDeleting && isSelected)

  return (
    <div
      ref={rowRef}
      className={`row ${styles.rowContainer}`}
      style={
        {
          '--swipe-offset': `${swipeOffset}px`,
          ...(isDeleting ? { height: 0, '--delete-scale': 0 } : null),
        } as React.CSSProperties
      }
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {onDelete && (
        <div className={styles.deleteBackground}>
          <div
            className={`${styles.deleteIcon} ${isOverThreshold ? styles.deleteIconRed : ''}`}
          >
            🗑️
          </div>
        </div>
      )}
      <div
        className={`${styles.rowContent}${isSwiping ? ` ${styles.rowContentNoTransition}` : ''}${isActive ? ` ${styles.rowContentCurrent}` : ''}${isSelected ? ` ${styles.rowContentActive}` : ''}`}
        aria-current={isActive ? 'page' : undefined}
      >
        {imgSrc ? (
          <img
            onClick={onClickImg}
            src={imgSrc}
            alt={typeof label === 'string' ? label : ''}
            className={styles.img}
            width="50"
            height="50"
          />
        ) : lastHasImages ? (
          <div onClick={onClickImg} className={styles.imgDiv}>{imgPlaceholder}</div>
        ) : (
          <div />
        )}
        {onSelect && (
          <SelectBox isSelected={isSelected} onSelect={onSelect} />
        )}
        <div
          onClick={onClickLabel}
          className={styles.label}
          role={onClick ? 'button' : undefined}
          tabIndex={onClick ? 0 : undefined}
          onKeyDown={onClick ? event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onClick()
            }
          } : undefined}
        >
          {label}
          <ValidationMarks
            mark={validationMark}
            counts={validationCounts}
          />
        </div>
        {onDelete && <Bin onDelete={triggerDelete} />}
      </div>
    </div>
  )
}
