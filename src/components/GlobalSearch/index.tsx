import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import type { ComponentType, KeyboardEvent } from 'react'
import { useEffect, useId, useMemo, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { MdSearch } from 'react-icons/md'
import { useIntl } from 'react-intl'
import { usePGlite } from '@electric-sql/pglite-react'
import { useNavigate } from '@tanstack/react-router'

import { useUrlPanes } from '../../modules/useUrlPanes.ts'
import {
  highlightLabel,
  normalizeSearchTerm,
  search,
  searchEntityHeadings,
  searchTarget,
  type SearchEntityKey,
  type SearchHit,
} from '../../modules/globalSearch.ts'
import { globalSearchOpenAtom, isMobileViewAtom } from '../../store.ts'
import headerStyles from '../LayoutProtected/Header/Menu.module.css'
import styles from './index.module.css'

const {
  Button,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  Input,
  Listbox,
  Option,
  OptionGroup,
} = fluentUiReactComponents

// Fluent UI's TooltipProps requires `relationship`, but it is optional at runtime
const Tooltip = fluentUiReactComponents.Tooltip as ComponentType<
  Omit<TooltipProps, 'relationship'> & {
    relationship?: TooltipProps['relationship']
  }
>

// long enough that typing a word does not run a query per letter, short
// enough that the list feels attached to the keys
const searchDebounceMs = 200

/** The header's search button: opens the palette (GlobalSearchDialog). */
export const GlobalSearchButton = () => {
  const { formatMessage } = useIntl()
  const setOpen = useSetAtom(globalSearchOpenAtom)
  const title = formatMessage({
    id: 'globalSearchButton',
    defaultMessage: 'Suchen',
  })

  return (
    <Tooltip content={title}>
      <Button
        size="medium"
        appearance="transparent"
        icon={<MdSearch />}
        onClick={() => setOpen(true)}
        className={headerStyles.button}
        aria-label={title}
      />
    </Tooltip>
  )
}

// typing here must not open the palette: Ctrl+K inserts a link in the
// rich-text and markdown fields, "/" is text everywhere
const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

type OptionEntry = {
  hit: SearchHit
  // the index in the order the arrow keys walk the options
  index: number
  id: string
  value: string
}

/**
 * The search palette, and the shortcuts that open it ("/" and Ctrl+K).
 *
 * It runs one query over the rows the browser holds — offline too — and
 * opens the form of the hit that is chosen (see modules/globalSearch.ts).
 *
 * Mounted beside the header, not as part of the button: the MenuBar only
 * mounts a collapsed child while its hamburger is open, and the shortcuts
 * have to work always.
 */
export const GlobalSearchDialog = () => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const navigate = useNavigate()
  const [open, setOpen] = useAtom(globalSearchOpenAtom)
  const isMobileView = useAtomValue(isMobileViewAtom)
  const [panes, setPanes] = useUrlPanes()

  const [term, setTerm] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [failed, setFailed] = useState(false)
  // which option the arrow keys are on
  const [active, setActive] = useState(0)
  const words = useMemo(() => normalizeSearchTerm(term) ?? [], [term])
  const listboxId = useId()

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (isEditable(event.target)) return
      const opens =
        event.ctrlKey || event.metaKey ?
          !event.altKey && event.key.toLowerCase() === 'k'
        : event.key === '/'
      if (!opens) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setOpen])

  // A stale answer must not overwrite a newer one when queries overtake
  // each other, so every run owns a flag that its cleanup turns off.
  useEffect(() => {
    if (!open || !words.length) {
      setHits([])
      setFailed(false)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const result = await search(db, term)
        if (cancelled) return
        setHits(result)
        setActive(0)
        setFailed(false)
      } catch (error) {
        if (cancelled) return
        // e.g. this browser's database has not received searchText.sql yet
        console.error('Global search failed:', error)
        setHits([])
        setFailed(true)
      }
    }, searchDebounceMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [db, open, term, words.length])

  // the hits arrive in groups; each heading shows its full size
  const groups = useMemo(() => {
    const grouped = new Map<SearchEntityKey, OptionEntry[]>()
    hits.forEach((hit, index) => {
      const entry: OptionEntry = {
        hit,
        index,
        id: `${listboxId}-${index}`,
        value: String(index),
      }
      grouped.set(hit.entity, [...(grouped.get(hit.entity) ?? []), entry])
    })
    return [...grouped].map(([entity, entries]) => ({
      entity,
      entries,
      total: entries[0]?.hit.total ?? entries.length,
    }))
  }, [hits, listboxId])

  const count = hits.length
  const activeIndex = Math.min(active, Math.max(count - 1, 0))
  const activeId = count ? `${listboxId}-${activeIndex}` : undefined

  useEffect(() => {
    document
      .getElementById(activeId ?? '')
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  const choose = async (hit: SearchHit | undefined) => {
    const target = hit ? searchTarget(hit) : null
    if (!target) return
    setOpen(false)
    // The form has to be on screen when it opens. On a phone only one pane
    // is, so the data pane takes over. The panes go first: the navigation
    // keeps the url params as they are at that moment.
    if (!panes.includes('data')) {
      await setPanes(isMobileView ? ['data'] : [...panes, 'data'])
    }
    await navigate(target)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive(Math.min(activeIndex + 1, Math.max(count - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive(Math.max(activeIndex - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      void choose(hits[activeIndex])
    }
  }

  const title = formatMessage({
    id: 'globalSearchButton',
    defaultMessage: 'Suchen',
  })
  const message =
    failed ?
      formatMessage({
        id: 'globalSearchUnavailable',
        defaultMessage: 'Die Suche ist gerade nicht verfügbar',
      })
    : words.length === 0 && term.trim() ?
      formatMessage({
        id: 'globalSearchTooShort',
        defaultMessage: 'Mindestens 2 Zeichen',
      })
    : words.length > 0 && !count ?
      formatMessage({
        id: 'globalSearchNoResults',
        defaultMessage: 'Keine Resultate',
      })
    : null

  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody className={styles.body}>
          <DialogTitle className={styles.title}>{title}</DialogTitle>
          <Input
            className={styles.input}
            size="large"
            autoFocus
            value={term}
            onChange={(_, data) => setTerm(data.value)}
            onKeyDown={onKeyDown}
            placeholder={formatMessage({
              id: 'globalSearchPlaceholder',
              defaultMessage: 'Suchen nach Orten, Arten, Jahren…',
            })}
            role="combobox"
            aria-expanded={count > 0}
            aria-controls={count > 0 ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            contentAfter={<MdSearch className={styles.inputIcon} />}
          />
          {message && <p className={styles.message}>{message}</p>}
          {count > 0 && (
            <Listbox
              id={listboxId}
              className={styles.listbox}
              // the input keeps the focus; the arrows move through the options
              disableAutoFocus
              aria-label={title}
              onOptionSelect={(_, data) =>
                void choose(hits[Number(data.optionValue)])
              }
            >
              {groups.map((group) => (
                <OptionGroup
                  key={group.entity}
                  label={
                    <>
                      {formatMessage(searchEntityHeadings[group.entity])}{' '}
                      <span className={styles.count}>{group.total}</span>
                    </>
                  }
                >
                  {group.entries.map((entry) => (
                    <Option
                      key={entry.id}
                      id={entry.id}
                      value={entry.value}
                      text={entry.hit.label ?? ''}
                      className={
                        entry.index === activeIndex ?
                          styles.activeOption
                        : undefined
                      }
                      onMouseEnter={() => setActive(entry.index)}
                    >
                      <span className={styles.label}>
                        {highlightLabel(entry.hit.label ?? '', words).map(
                          (part, i) =>
                            part.match ?
                              <mark
                                key={i}
                                className={styles.mark}
                              >
                                {part.text}
                              </mark>
                            : <span key={i}>{part.text}</span>,
                        )}
                      </span>
                      {entry.hit.path && (
                        <span className={styles.path}>{entry.hit.path}</span>
                      )}
                    </Option>
                  ))}
                </OptionGroup>
              ))}
            </Listbox>
          )}
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
