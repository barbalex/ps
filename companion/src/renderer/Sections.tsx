import { useEffect, useRef, type ReactNode } from 'react'

import type { AgentStatus } from '../agent/protocol.ts'
import type { LogLine } from '../main/logs.ts'
import { CONNECTION, GIS_LAYERS, clock, gisViews, inSeconds } from './format.ts'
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
  area: 'sync' | 'connections' | 'edits' | 'log'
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

export const Edits = ({ status }: { status: AgentStatus }) => {
  const { edits, paused } = status
  return (
    <Card
      title={texts.edits}
      area="edits"
    >
      <ul>
        <li>{texts.pending(edits.pending, paused)}</li>
        <li>{texts.sent(edits.sent)}</li>
        <li>{texts.rejected(edits.rejected)}</li>
      </ul>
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
      {/* what to do with these values: open at first, to be closed by whoever
          knows it */}
      <details
        className="how"
        open
      >
        <summary>{texts.inQgis}</summary>
        <ol>
          {texts.qgisSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <ul className="layers">
          {GIS_LAYERS.map((layer) => (
            <li key={layer.name}>
              <code>{gisViews(layer).join(', ')}</code>
              {layer.shapes.length === 0 ? ` — ${texts.theProjectAreas}` : ''}
              {' ('}
              {texts.key(layer.key)})
            </li>
          ))}
        </ul>
        <p>{texts.fromGis}</p>
        <p>{texts.otherGis}</p>
      </details>
    </Card>
  )
}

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
