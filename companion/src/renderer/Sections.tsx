import { useEffect, useRef, type ReactNode } from 'react'

import type {
  AgentStatus,
  DataReport,
  EditView,
  LayerView,
  SubprojectView,
} from '../agent/protocol.ts'
import type { LogLine } from '../main/logs.ts'
import { CONNECTION, clock, inSeconds, sizeOf } from './format.ts'
import { SubprojectPicker } from './SubprojectPicker.tsx'
import { texts } from './texts.ts'

/**
 * What the window shows of the agent's status, piece by piece — each a
 * plain function of a status, so that a test can render them in Node. They
 * ask nothing and decide nothing: the window's state is in App.tsx. Where
 * each stands is the board's (styles.css): a card names its place.
 */

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="row">
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
)

const Card = ({
  title,
  area,
  children,
}: {
  title: string
  /** the card's place on the board */
  area: 'sync' | 'connections' | 'data' | 'edits' | 'log'
  children: ReactNode
}) => (
  <section className={`card card--${area}`}>
    <h2>{title}</h2>
    {children}
  </section>
)

export const Sync = ({ status }: { status: AgentStatus }) => {
  const { sync, gate, scope } = status
  const pruned = scope?.pruned
  const left =
    pruned === null || pruned === undefined ?
      null
    : [
        pruned.projects > 0 ? texts.projects(pruned.projects) : null,
        pruned.subprojects > 0 ? texts.subprojects(pruned.subprojects) : null,
        pruned.places > 0 ? texts.places(pruned.places) : null,
      ]
        .filter((part) => part !== null)
        .join(', ')
  return (
    <Card
      title={texts.sync}
      area="sync"
    >
      <dl>
        <Row name={texts.progress}>
          <progress
            max={Math.max(sync.stages, 1)}
            value={sync.appliedStages}
          />
          <span>{texts.stages(sync.appliedStages, sync.stages)}</span>
        </Row>
        <Row name={texts.errors}>
          {sync.errors === 0 ?
            texts.none
          : texts.errorsOf(sync.errors, sync.lastError)}
        </Row>
        {(sync.restarts > 0 || sync.retryAt !== null) && (
          <Row name={texts.service}>
            {sync.retryAt === null ?
              texts.serviceRestarted(sync.restarts)
            : texts.serviceRetrying(sync.restarts, inSeconds(sync.retryAt))}
          </Row>
        )}
        <Row name={texts.scope}>
          {scope === null ?
            texts.scopeNotYet
          : scope.error !== undefined ?
            texts.scopeError(clock(scope.at), scope.error)
          : left === null ?
            texts.scopeAt(clock(scope.at))
          : left === '' ?
            texts.scopeNothingLeft(clock(scope.at))
          : texts.scopeLeft(clock(scope.at), left)}
        </Row>
        <Row name={texts.clients}>
          {gate.waitingSince !== null ?
            texts.clientsWaiting(clock(gate.waitingSince))
          : gate.failures > 0 ?
            texts.clientsFailed(gate.failures, gate.lastFailure)
          : texts.clientsQuiet}
        </Row>
      </dl>
    </Card>
  )
}

export const Edits = ({
  status,
  edits,
  asking,
  busy,
  onCopy,
  onAskDiscard,
  onKeep,
  onKeepFile,
  onBringEdits,
  onDiscard,
}: {
  status: AgentStatus
  /** the edits one by one, the newest first; null where none were listed yet */
  edits: EditView[] | null
  /** the edit a discard is asked about; null where none is */
  asking: string | null
  /** the window waits for something */
  busy: boolean
  onCopy(edit: EditView): void
  onAskDiscard(edit: EditView): void
  onKeep(): void
  /** the edits that wait are kept in a file — asked where by the main process */
  onKeepFile(): void
  /** edits are brought back from a file — asked which by the main process */
  onBringEdits(): void
  onDiscard(edit: EditView): void
}) => {
  const { edits: counts, paused } = status
  const listed = edits ?? []
  // the counts are the agent's, the list may be a moment behind them
  const more = Math.max(
    0,
    counts.pending + counts.sent + counts.rejected - listed.length,
  )
  // what the server has not accepted yet is the user's work: it can be kept
  const unsent = counts.pending + counts.rejected
  return (
    <Card
      title={texts.edits}
      area="edits"
    >
      <ul>
        <li>{texts.pending(counts.pending, paused)}</li>
        <li>{texts.sent(counts.sent)}</li>
        <li>{texts.rejected(counts.rejected)}</li>
      </ul>
      {listed.length > 0 && (
        <ol className="edits">
          {listed.map((edit) => (
            <li
              key={edit.id}
              className={`edit edit--${edit.state}`}
            >
              <div>
                {texts.editOf(edit.table)} {edit.label ?? edit.rowId}
                <span className="muted">
                  {' — '}
                  {edit.state === 'pending' ?
                    texts.editSince(clock(edit.createdAt))
                  : edit.state === 'sent' ?
                    texts.editSent(clock(edit.sentAt ?? edit.createdAt))
                  : texts.editRefused}
                </span>
              </div>
              {edit.message !== null && (
                <div className="edit__why">{edit.message}</div>
              )}
              <div className="edit__choices">
                {edit.state !== 'sent' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCopy(edit)}
                  >
                    {texts.copyGeometry}
                  </button>
                )}
                {edit.state === 'rejected' && asking !== edit.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAskDiscard(edit)}
                  >
                    {texts.discard}
                  </button>
                )}
              </div>
              {asking === edit.id && (
                <div
                  className="ask"
                  role="alertdialog"
                  aria-label={texts.discard}
                >
                  <p>{texts.discardAsk}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onDiscard(edit)}
                  >
                    {texts.discardIt}
                  </button>{' '}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onKeep}
                  >
                    {texts.keepIt}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {more > 0 && <p className="muted">{texts.moreEdits(more)}</p>}
      {/* what the server has not accepted is kept in a file by hand, and
          brought back by hand (proposal, §10) — the way back is offered
          always, for nothing needs to wait here to bring something back */}
      <div className="edit__choices edits__file">
        {unsent > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={onKeepFile}
          >
            {texts.keepEdits}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onBringEdits}
        >
          {texts.bringEdits}
        </button>
      </div>
    </Card>
  )
}

/**
 * What is on this computer — the proposal's "see the projects being synced",
 * and the deliberate removal of the data (§6): asked in the card itself, for
 * the edits the server has not accepted are the user's work. And of each
 * project how many of its subprojects the GIS offers — the working set
 * (agent/workingSet.ts), chosen here where an agent serves.
 */
export const LocalData = ({
  overview,
  mine,
  signedIn,
  canKeep,
  canChoose,
  picking,
  subprojects,
  asking,
  busy,
  onAsk,
  onKeep,
  onKeepFile,
  onPick,
  onChoose,
  onClosePicker,
  onRemove,
}: {
  overview: DataReport | null
  /** whether it is the signed-in user's own data */
  mine: boolean
  signedIn: boolean
  /** whether an agent serves: only then can the waiting edits be kept in a file */
  canKeep: boolean
  /** whether an agent serves: only then can a project’s subprojects be chosen for the GIS */
  canChoose: boolean
  /** the project whose subprojects are being chosen — its picker is open; null where none is */
  picking: string | null
  /** their list as the agent gives it; null while it is read, or where none is picked */
  subprojects: SubprojectView[] | null
  /** whether the removal is asked about */
  asking: boolean
  busy: boolean
  onAsk(): void
  onKeep(): void
  /** the waiting edits are kept in a file — asked where by the main process */
  onKeepFile(): void
  /** the picker of a project’s subprojects opens */
  onPick(projectId: string): void
  /**
   * The subprojects the GIS offers from now on — null: all of them. Said by
   * what it came to.
   */
  onChoose(subprojectIds: string[] | null): void
  onClosePicker(): void
  onRemove(discardEdits: boolean): void
}) => {
  if (overview === null || !overview.present) return null
  const places = overview.projects.reduce((sum, { places }) => sum + places, 0)
  const whose =
    overview.owner === null ?
      null
    : overview.owner.email || overview.owner.userId
  const { unsent } = overview
  return (
    <Card
      title={texts.localData}
      area="data"
    >
      <p>
        {texts.localDataHolds(
          sizeOf(overview.bytes),
          overview.projects.length,
          places,
        )}
      </p>
      {/* not the signed-in user's, or nobody is: said here, before anything is
          asked about it */}
      {!mine && whose !== null && <p>{texts.dataOf(whose)}</p>}
      {overview.projects.length > 0 && (
        <ul className="projects">
          {overview.projects.map((project) => (
            <li
              key={project.id}
              className="project"
            >
              <div className="project__line">
                <span>
                  {project.name}{' '}
                  <span className="muted">
                    (
                    {texts.projectCounts(
                      project.subprojects,
                      project.places,
                      project.chosen,
                    )}
                    )
                  </span>
                </span>
                {/* the working set: a choice where an agent serves, and the
                    project has two subprojects at least to choose among */}
                {canChoose &&
                  project.subprojects > 1 &&
                  picking !== project.id && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onPick(project.id)}
                    >
                      {texts.chooseSubprojects}
                    </button>
                  )}
              </div>
              {picking === project.id &&
                (subprojects === null ?
                  <p className="muted">{texts.readingSubprojects}</p>
                : <SubprojectPicker
                    project={project}
                    subprojects={subprojects}
                    busy={busy}
                    onApply={onChoose}
                    onCancel={onClosePicker}
                  />)}
            </li>
          ))}
        </ul>
      )}
      {asking ?
        <div
          className="ask"
          role="alertdialog"
          aria-label={texts.removeData}
        >
          <p>{texts.removeAsk(mine ? null : whose)}</p>
          {unsent > 0 && <p>{texts.removeLoses(unsent)}</p>}
          {/* the file is the way to keep them: offered where an agent serves,
              for only it holds the outbox — else said how to get there */}
          {unsent > 0 && !canKeep && (
            <p className="muted">{texts.removeKeepHow(signedIn)}</p>
          )}
          {signedIn && <p>{texts.removeAnew}</p>}
          <p className="muted">{texts.removeKeeps}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => onRemove(unsent > 0)}
          >
            {unsent > 0 ? texts.removeDiscarding(unsent) : texts.removeIt}
          </button>{' '}
          {unsent > 0 && canKeep && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onKeepFile}
              >
                {texts.removeKeepFirst}
              </button>{' '}
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onKeep}
          >
            {texts.keepIt}
          </button>
        </div>
      : <button
          type="button"
          disabled={busy}
          onClick={onAsk}
        >
          {texts.removeData}
        </button>
      }
    </Card>
  )
}

export const Connections = ({
  status,
  copying,
  onCopy,
}: {
  status: AgentStatus
  copying: boolean
  onCopy(): void
}) => {
  const { connections, port } = status
  return (
    <Card
      title={texts.connections}
      area="connections"
    >
      <p>
        {texts.inUse(
          connections.activeConnections,
          connections.maxConnections,
          connections.queuedQueries,
        )}
      </p>
      <dl>
        <Row name={texts.host}>
          <code>{CONNECTION.host}</code>
        </Row>
        <Row name={texts.port}>
          <code>{port}</code>
        </Row>
        <Row name={texts.database}>
          <code>{CONNECTION.database}</code>
        </Row>
        <Row name={texts.user}>
          <code>{CONNECTION.user}</code>
        </Row>
        <Row name={texts.password}>
          <code>{CONNECTION.password}</code>
        </Row>
      </dl>
      <button
        type="button"
        disabled={copying}
        onClick={onCopy}
      >
        {texts.copy}
      </button>
    </Card>
  )
}

/**
 * What to do with the connection values: the way from QGIS, a card across the
 * board — beside the values it was twice their card's height. Open at first,
 * and then as it was left (App.tsx, remember.ts).
 */
export const HowToConnect = ({
  open,
  onLeave,
  layers,
}: {
  open: boolean
  /** the way was opened or closed: to be remembered */
  onLeave(open: boolean): void
  /** the layers the agent says exist; null where it has not said yet */
  layers: LayerView[] | null
}) => (
  <details
    className="card card--how how"
    open={open}
    onToggle={(event) => onLeave(event.currentTarget.open)}
  >
    <summary>{texts.inQgis}</summary>
    <ol>
      {texts.qgisSteps.map((step, at) => (
        <li key={step}>
          {step}
          {at === texts.qgisWindowAt && (
            <table className="window">
              <tbody>
                {texts.qgisWindow.map(([field, what]) => (
                  <tr key={field}>
                    <th scope="row">{field}</th>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </li>
      ))}
    </ol>
    <p>{texts.layersHow}</p>
    {layers !== null && layers.length > 0 && (
      <>
        <p className="layers-here">{texts.layersHere}</p>
        <ul className="layers">
          {layers.map((layer) => (
            <li key={layer.name}>
              <code>{layer.name}</code> ({texts.key(layer.key)})
            </li>
          ))}
        </ul>
      </>
    )}
    <p>{texts.fromGis}</p>
    {/* one of the window’s two links out: the desktop’s browser opens it (src/main/outside.ts) */}
    <p>
      {texts.otherGis} {texts.tryIt}{' '}
      {texts.testersGuide.map((guide, at) => (
        <span key={guide.address}>
          {at > 0 && ' · '}
          <a
            href={guide.address}
            target="_blank"
            rel="noopener noreferrer"
          >
            {guide.language}
          </a>
        </span>
      ))}
    </p>
  </details>
)

/**
 * The agent's output with its end in view: it follows the newest line, unless
 * the user scrolled up to read — then it stays where they put it.
 */
export const Log = ({ lines }: { lines: LogLine[] }) => {
  const list = useRef<HTMLOListElement>(null)
  const following = useRef(true)
  const onScroll = () => {
    const element = list.current
    if (element) {
      following.current =
        element.scrollHeight - element.scrollTop - element.clientHeight < 8
    }
  }
  useEffect(() => {
    const element = list.current
    if (element && following.current) element.scrollTop = element.scrollHeight
  }, [lines])
  return (
    <Card
      title={texts.log}
      area="log"
    >
      {lines.length === 0 ?
        <p className="muted">{texts.nothingSaid}</p>
      : <ol
          ref={list}
          className="log"
          onScroll={onScroll}
          tabIndex={0}
          aria-label={texts.log}
        >
          {lines.map((line, index) => (
            <li
              key={index}
              className={`log-line log-line--${line.stream}`}
            >
              {line.text}
            </li>
          ))}
        </ol>
      }
    </Card>
  )
}
