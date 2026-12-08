import { useState } from 'react'

import type { ProjectView, SubprojectView } from '../agent/protocol.ts'
import { choiceOf, foundUnder, namedBy } from './format.ts'
import { texts } from './texts.ts'

/**
 * The picker of a project’s subprojects — the working set
 * (agent/workingSet.ts): which of them the GIS offers. In apflora a
 * subproject is a species, and a topos manager whose roles reach six hundred
 * of them works with a list of their own.
 *
 * Three ways to choose, for three lists a user may have in hand: tick them
 * one by one, searched by name; choose all the search finds; or paste names,
 * one a line, as a species list is copied out of a document — each matched on
 * its whole name, and the ones matched by no subproject named back, that they
 * can be found by hand.
 *
 * The choice is a draft until Apply: what the GIS offers now is what is
 * ticked at first. The window is asked to make it (App.tsx) — the picker asks
 * nothing itself, and decides nothing but what is listed and ticked.
 */

export const SubprojectPicker = ({
  project,
  subprojects,
  busy,
  onApply,
  onCancel,
}: {
  project: ProjectView
  /** the project’s subprojects as the agent lists them, by name */
  subprojects: SubprojectView[]
  /** the window waits for the choice to be made: everything waits with it */
  busy: boolean
  onApply(subprojectIds: string[] | null): void
  onCancel(): void
}) => {
  /** what is chosen in the draft: at first what the GIS offers now */
  const [draft, setDraft] = useState<ReadonlySet<string>>(
    () => new Set(subprojects.filter((one) => one.inGis).map((one) => one.id)),
  )
  const [search, setSearch] = useState('')
  const [pasted, setPasted] = useState('')
  /** what the pasted names came to, once they were chosen */
  const [cameOf, setCameOf] = useState<{
    found: number
    notFound: string[]
  } | null>(null)

  const listed = foundUnder(subprojects, search)
  const searching = search.trim() !== ''

  const offer = (ids: readonly string[], on: boolean) =>
    setDraft((now) => {
      const next = new Set(now)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })

  const choosePasted = () => {
    const { chosen, notFound } = namedBy(subprojects, pasted)
    offer(
      chosen.map(({ id }) => id),
      true,
    )
    setCameOf({ found: chosen.length, notFound })
  }

  return (
    <div
      className="picker"
      role="group"
      aria-label={texts.inTheGis}
    >
      <p className="picker__title">
        {texts.inTheGis} — {project.name}
      </p>
      <input
        type="search"
        aria-label={texts.search}
        placeholder={texts.search}
        value={search}
        disabled={busy}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <div className="picker__actions">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            offer(
              subprojects.map(({ id }) => id),
              true,
            )
          }
        >
          {texts.chooseAll}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDraft(new Set())}
        >
          {texts.chooseNone}
        </button>
        {searching && listed.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              offer(
                listed.map(({ id }) => id),
                true,
              )
            }
          >
            {texts.chooseFound(listed.length)}
          </button>
        )}
      </div>
      <ul className="picker__list">
        {listed.map((subproject) => (
          <li key={subproject.id}>
            <label>
              <input
                type="checkbox"
                checked={draft.has(subproject.id)}
                disabled={busy}
                onChange={(event) =>
                  offer([subproject.id], event.currentTarget.checked)
                }
              />
              <span>
                {subproject.name}{' '}
                <span className="muted">
                  ({texts.places(subproject.places)})
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {listed.length === 0 && <p className="muted">{texts.noneFound}</p>}
      <textarea
        rows={3}
        aria-label={texts.pasteNames}
        placeholder={texts.pasteNames}
        value={pasted}
        disabled={busy}
        onChange={(event) => setPasted(event.currentTarget.value)}
      />
      <div className="picker__actions">
        <button
          type="button"
          disabled={busy || pasted.trim() === ''}
          onClick={choosePasted}
        >
          {texts.chooseThem}
        </button>
      </div>
      {cameOf !== null && (
        <p className="muted">{texts.pasted(cameOf.found, cameOf.notFound)}</p>
      )}
      <p className="muted">{texts.choiceWhat}</p>
      <p>{texts.chosenOf(draft.size, subprojects.length)}</p>
      <div className="picker__actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => onApply(choiceOf(draft, subprojects.length))}
        >
          {texts.apply}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          {texts.cancel}
        </button>
      </div>
    </div>
  )
}
