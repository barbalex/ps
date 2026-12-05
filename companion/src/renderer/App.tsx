import { useEffect, useState } from 'react'

import type { CompanionView } from '../main/bridge.ts'
import type { IdentityState } from '../main/identity.ts'
import type { LogLine } from '../main/logs.ts'
import type { CompanionApi } from '../main/preload.ts'
import type { SupervisorView } from '../main/supervisor.ts'
import { stateKind, stateWhy, stateWord } from '../main/state.ts'
import { clock, connectionUri, inSeconds, said } from './format.ts'
import { Connections, Edits, Log, Sync } from './Sections.tsx'
import { texts } from './texts.ts'

/**
 * The companion's window — local-postgis-sync-proposal.md, §6. It shows what
 * the main process tells it of the agent and of the sign-in, and hands it the
 * window's few choices (bridge.ts); it holds no state of the agent's own,
 * reaches nothing but `window.companion`, and says every word from texts.ts.
 */

/** how many lines of the agent's output the window keeps in view */
export const LOG_LINES = 200

/** what the window waits for; one thing at a time */
type Busy =
  'pause' | 'resume' | 'restart' | 'open' | 'copy' | 'signIn' | 'signOut' | null

/** the agent's state in the window's corner, in its colour */
export const StateBadge = ({ supervisor }: { supervisor: SupervisorView }) => (
  <span className={`state state--${stateKind(supervisor)}`}>
    {stateWord(supervisor)}
  </span>
)

/**
 * Why the agent is not there, or comes again — its own words where it said
 * them, as a line of their own under the badge (a reason is a sentence, and
 * a badge is cut short). Signed out is no fault of anything: said quietly.
 */
export const Why = ({ supervisor }: { supervisor: SupervisorView }) => {
  const why = stateWhy(supervisor)
  if (why === null) return null
  return (
    <p
      className={`why${supervisor.phase === 'signedOut' ? ' why--quiet' : ''}`}
    >
      {why}
      {supervisor.retryAt !== null &&
        ` — ${texts.againIn(inSeconds(supervisor.retryAt))}`}
    </p>
  )
}

/**
 * Who is signed in — and, where nothing could be kept, that this lasts the
 * session only.
 */
export const SignedIn = ({
  identity,
}: {
  identity: Extract<IdentityState, { state: 'signed-in' }>
}) => (
  <>
    <p className="signed-in">{texts.signedInAs(identity.user)}</p>
    {identity.sessionOnly && (
      <p
        className="notice"
        role="status"
      >
        {texts.sessionOnly}
      </p>
    )}
  </>
)

/** what the companion is: said first, signed in or not */
export const About = () => <p className="about">{texts.whatItIs}</p>

export const App = ({ api }: { api: CompanionApi | undefined }) => {
  const [view, setView] = useState<CompanionView | null>(null)
  const [lines, setLines] = useState<LogLine[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>(null)

  useEffect(() => {
    if (!api) return
    let live = true
    /** the view as the main process tells it, with the agent's output since */
    const show = (told: CompanionView) => {
      setView(told)
      api
        .logs(LOG_LINES)
        .then((lines) => {
          if (live) setLines(lines)
        })
        .catch(() => undefined)
    }
    api
      .view()
      .then(show)
      .catch((error: unknown) => {
        if (live) setNotice(said(error))
      })
    const untell = api.onView(show)
    return () => {
      live = false
      untell()
    }
  }, [api])

  /**
   * One of the window's choices, and what to say once it is done. What went
   * wrong is said, and outlived: nothing else in the window depends on it.
   */
  const choose = async (
    what: Exclude<Busy, null>,
    run: () => Promise<unknown>,
    done: string | null = null,
  ) => {
    setBusy(what)
    setNotice(null)
    try {
      await run()
      if (done !== null) setNotice(done)
    } catch (error) {
      setNotice(said(error))
    } finally {
      setBusy(null)
    }
  }

  const supervisor = view?.supervisor ?? null
  const identity = view?.identity ?? null
  const status = supervisor?.status ?? null
  const phase = supervisor?.phase ?? null
  const signingIn = identity?.state === 'signing-in'
  // pausing and resuming need an agent that serves; restarting is no use
  // while one ends or one is about to be started
  const serving = phase === 'running' || phase === 'paused'
  const atRest =
    phase !== null && phase !== 'stopping' && phase !== 'restarting'

  return (
    <main className="app">
      <header>
        <h1>{texts.title}</h1>
        {supervisor !== null && <StateBadge supervisor={supervisor} />}
      </header>

      {supervisor !== null && <Why supervisor={supervisor} />}

      {identity?.state === 'signed-in' && <SignedIn identity={identity} />}

      {notice !== null && (
        <p
          className="notice"
          role="status"
        >
          {notice}
        </p>
      )}

      {!api ?
        <p className="muted">{texts.noBridge}</p>
      : <>
          {/* signed out, the way on is signing in; signed in, the agent's choices — and the way out */}
          <About />
          <div className="actions">
            {identity?.state !== 'signed-in' ?
              <button
                type="button"
                disabled={identity === null || signingIn || busy !== null}
                onClick={() => void choose('signIn', api.signIn)}
              >
                {signingIn ? texts.signingIn : texts.signIn}
              </button>
            : <>
                <button
                  type="button"
                  disabled={!serving || busy !== null}
                  onClick={() =>
                    phase === 'paused' ?
                      void choose('resume', api.resume)
                    : void choose('pause', api.pause)
                  }
                >
                  {phase === 'paused' ? texts.resume : texts.pause}
                </button>
                <button
                  type="button"
                  disabled={!atRest || busy !== null}
                  onClick={() => void choose('restart', api.restart)}
                >
                  {texts.restart}
                </button>
                <button
                  type="button"
                  disabled={view?.app.dataDir == null || busy !== null}
                  onClick={() => void choose('open', api.openDataDirectory)}
                >
                  {texts.openData}
                </button>
                <button
                  type="button"
                  disabled={!atRest || busy !== null}
                  onClick={() =>
                    void choose('signOut', api.signOut, texts.signedOut)
                  }
                >
                  {texts.signOut}
                </button>
              </>
            }
          </div>
          {signingIn && (
            <p
              className="muted"
              role="status"
            >
              {texts.waitingForBrowser}
            </p>
          )}
          {!signingIn && identity?.state === 'signed-out' && (
            <p className="muted">{texts.signInHow}</p>
          )}

          {view === null ?
            <p className="muted">{texts.loading}</p>
          : <>
              {/* no agent to show: what that means, until one is. Signed out
                  says why above, and how to go on */}
              {status === null && view.supervisor.phase !== 'signedOut' && (
                <p className="muted">{texts.noStatus[view.supervisor.phase]}</p>
              )}
              <div
                className={status === null ? 'board board--idling' : 'board'}
              >
                {status !== null && <Sync status={status} />}
                {status !== null && (
                  <Connections
                    status={status}
                    copying={busy === 'copy'}
                    onCopy={() =>
                      void choose(
                        'copy',
                        () =>
                          navigator.clipboard.writeText(
                            connectionUri(status.port),
                          ),
                        texts.copied,
                      )
                    }
                  />
                )}
                {status !== null && <Edits status={status} />}
                <Log lines={lines} />
              </div>

              {/* what runs here, and where the agent's data lives */}
              <footer className="muted">
                <div>{texts.about(view.app)}</div>
                {status !== null && (
                  <div>{texts.agent(status.pid, clock(status.startedAt))}</div>
                )}
                {view.app.dataDir !== null && (
                  <div>{texts.dataDir(view.app.dataDir)}</div>
                )}
              </footer>
            </>
          }
        </>
      }
    </main>
  )
}
