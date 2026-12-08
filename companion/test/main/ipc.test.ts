import { describe, expect, it, vi } from 'vitest'

import type { DataReport } from '../../src/agent/protocol.ts'
import {
  CHANNELS,
  MAX_LOG_LINES,
  isLogCount,
  type Bridge,
  type CompanionView,
} from '../../src/main/bridge.ts'
import { registerIpc, type Ipc } from '../../src/main/ipc.ts'
import type { SupervisorView } from '../../src/main/supervisor.ts'

// The window's calls: every one of them is one fixed thing, none takes
// anything from the window but a number of lines, the id of an edit it was
// shown, a yes or no — or a project's id and the subprojects chosen for the
// GIS — and none is answered to a page that is not the companion's own.

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'
const A_PROJECT = 'a50b4c1e-0000-7000-8000-0000000000a1'
const aReport: DataReport = {
  present: true,
  bytes: 318,
  projects: [],
  edits: [],
  layers: [],
  owner: null,
  unsent: 0,
}

const view: CompanionView = {
  supervisor: {
    phase: 'running',
    reason: null,
    retryAt: null,
    restarts: 0,
    status: null,
  } satisfies SupervisorView,
  identity: {
    state: 'signed-in',
    user: { id: '42', email: 'me@example.com', name: 'Me' },
    sessionOnly: false,
  },
  app: {
    version: '0.1.0',
    electron: '45.6.1',
    node: '24.23.0',
    platform: 'linux x64',
    dataDir: '/home/me/.ps-companion',
    language: 'en',
    update: null,
    releases: 'https://github.com/barbalex/ps/releases',
    installed: true,
    startWithComputer: false,
    tray: true,
  },
}

const harness = () => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >()
  const ipc: Ipc = {
    handle: (channel, listener) => {
      handlers.set(channel, listener)
    },
  }
  const bridge: Bridge = {
    view: vi.fn(async () => view),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
    logs: vi.fn(async () => []),
    openDataDirectory: vi.fn(async () => undefined),
    signIn: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    overview: vi.fn(async () => aReport),
    diagnostics: vi.fn(async () => 'the report'),
    keepEdits: vi.fn(async () => ({
      waiting: 2,
      kept: 2,
      path: '/home/me/kept.json',
    })),
    bringEdits: vi.fn(async () => ({ kept: 2, broken: 0 })),
    subprojects: vi.fn(async () => []),
    chooseSubprojects: vi.fn(async () => ({
      chosen: 2,
      dropped: 5,
      created: 0,
    })),
    startWithComputer: vi.fn(async () => undefined),
    discardEdit: vi.fn(async () => undefined),
    removeData: vi.fn(async () => undefined),
    quit: vi.fn(async () => undefined),
  }
  /** the companion's own window, as an event's sender */
  const own = { sender: { id: 7 } }
  registerIpc(ipc, bridge, (event) => event === own)
  const handler = (channel: string) => {
    const found = handlers.get(channel)
    if (found === undefined) throw new Error(`nothing handles ${channel}`)
    return found
  }
  return { handlers, bridge, own, handler }
}

describe('the window’s calls', () => {
  it('are the allowlist, and no channel beside it', () => {
    const { handlers } = harness()
    expect([...handlers.keys()].sort()).toEqual(Object.values(CHANNELS).sort())
    expect(Object.values(CHANNELS)).toHaveLength(19)
    for (const channel of Object.values(CHANNELS)) {
      expect(channel.startsWith('companion:')).toBe(true)
    }
    expect(CHANNELS).toEqual({
      view: 'companion:view',
      pause: 'companion:pause',
      resume: 'companion:resume',
      stop: 'companion:stop',
      restart: 'companion:restart',
      logs: 'companion:logs',
      openDataDirectory: 'companion:open-data-directory',
      signIn: 'companion:sign-in',
      signOut: 'companion:sign-out',
      overview: 'companion:overview',
      diagnostics: 'companion:diagnostics',
      keepEdits: 'companion:keep-edits',
      bringEdits: 'companion:bring-edits',
      subprojects: 'companion:subprojects',
      chooseSubprojects: 'companion:choose-subprojects',
      startWithComputer: 'companion:start-with-computer',
      discardEdit: 'companion:discard-edit',
      removeData: 'companion:remove-data',
      quit: 'companion:quit',
    })
  })

  it('each does its one thing, with nothing handed over from the window', async () => {
    const { bridge, own, handler } = harness()
    expect(await handler(CHANNELS.view)(own)).toEqual(view)
    expect(bridge.view).toHaveBeenCalledTimes(1)

    for (const [channel, done] of [
      [CHANNELS.pause, bridge.pause],
      [CHANNELS.resume, bridge.resume],
      [CHANNELS.stop, bridge.stop],
      [CHANNELS.restart, bridge.restart],
      [CHANNELS.openDataDirectory, bridge.openDataDirectory],
      [CHANNELS.signIn, bridge.signIn],
      [CHANNELS.signOut, bridge.signOut],
      [CHANNELS.quit, bridge.quit],
    ] as const) {
      await expect(
        handler(channel)(own, 'anything', 42, { path: '/etc' }),
      ).resolves.toBeUndefined()
      expect(done).toHaveBeenCalledTimes(1)
      expect(vi.mocked(done).mock.calls).toHaveLength(1)
      expect(vi.mocked(done).mock.calls[0]).toEqual([])
    }

    // the overview is the one call that answers with more than nothing — and
    // the diagnostics, which takes nothing for it
    expect(await handler(CHANNELS.overview)(own, 'anything', 42)).toEqual(
      aReport,
    )
    expect(vi.mocked(bridge.overview).mock.calls).toEqual([[]])
    expect(await handler(CHANNELS.diagnostics)(own, 'anything', 42)).toBe(
      'the report',
    )
    expect(vi.mocked(bridge.diagnostics).mock.calls).toEqual([[]])
    // and the kept edits, both ways: the window names no path
    expect(await handler(CHANNELS.keepEdits)(own, '/etc/passwd')).toEqual({
      waiting: 2,
      kept: 2,
      path: '/home/me/kept.json',
    })
    expect(vi.mocked(bridge.keepEdits).mock.calls).toEqual([[]])
    expect(await handler(CHANNELS.bringEdits)(own, '/etc/passwd')).toEqual({
      kept: 2,
      broken: 0,
    })
    expect(vi.mocked(bridge.bringEdits).mock.calls).toEqual([[]])

    expect(
      await handler(CHANNELS.logs)(own, 25, 'anything', { count: 0 }),
    ).toEqual([])
    expect(bridge.logs).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.logs).mock.calls[0]).toEqual([25])
  })

  it('are refused to anything that is not the companion’s own window', async () => {
    const { bridge, handler } = harness()
    for (const channel of Object.values(CHANNELS)) {
      for (const other of [
        { sender: { id: 8 } },
        { sender: { id: 7, origin: 'https://example.net' } },
        {},
        null,
        undefined,
      ]) {
        await expect(handler(channel)(other, 5)).rejects.toThrow(
          'not this window',
        )
      }
    }
    for (const done of Object.values(bridge)) {
      expect(done).not.toHaveBeenCalled()
    }
  })

  it('take a number of log lines, and nothing else', async () => {
    const { bridge, own, handler } = harness()
    for (const count of [1, 7, MAX_LOG_LINES]) {
      await handler(CHANNELS.logs)(own, count)
    }
    expect(vi.mocked(bridge.logs).mock.calls).toEqual([[1], [7], [1000]])

    for (const notALineCount of [
      0,
      -1,
      MAX_LOG_LINES + 1,
      1.5,
      NaN,
      Infinity,
      '5',
      null,
      undefined,
      { count: 5 },
      [5],
    ]) {
      await expect(handler(CHANNELS.logs)(own, notALineCount)).rejects.toThrow(
        'a number of lines, 1 to 1000',
      )
      expect(isLogCount(notALineCount)).toBe(false)
    }
    expect(bridge.logs).toHaveBeenCalledTimes(3)
  })

  it('take the id of one edit — and nothing else', async () => {
    const { bridge, own, handler } = harness()
    await expect(
      handler(CHANNELS.discardEdit)(own, AN_EDIT, 'anything', 42),
    ).resolves.toBeUndefined()
    expect(vi.mocked(bridge.discardEdit).mock.calls).toEqual([[AN_EDIT]])

    for (const notAnId of [
      '',
      'places',
      'a50b4c1e-0000-7000-8000-00000000000',
      42,
      null,
      undefined,
      [AN_EDIT],
      { id: AN_EDIT },
    ]) {
      await expect(handler(CHANNELS.discardEdit)(own, notAnId)).rejects.toThrow(
        'the id of an edit',
      )
    }
    expect(bridge.discardEdit).toHaveBeenCalledTimes(1)
  })

  it('take a yes or no for the waiting edits — and nothing else', async () => {
    const { bridge, own, handler } = harness()
    for (const yesOrNo of [true, false]) {
      await expect(
        handler(CHANNELS.removeData)(own, yesOrNo, 'anything'),
      ).resolves.toBeUndefined()
    }
    expect(vi.mocked(bridge.removeData).mock.calls).toEqual([[true], [false]])

    for (const notYesOrNo of [
      'true',
      'false',
      1,
      0,
      null,
      undefined,
      { discardEdits: true },
      [true],
    ]) {
      await expect(
        handler(CHANNELS.removeData)(own, notYesOrNo),
      ).rejects.toThrow('whether to discard waiting edits: true or false')
    }
    expect(bridge.removeData).toHaveBeenCalledTimes(2)
  })

  it('take a yes or no for starting with the computer — and nothing else', async () => {
    const { bridge, own, handler } = harness()
    for (const yesOrNo of [true, false]) {
      await expect(
        handler(CHANNELS.startWithComputer)(own, yesOrNo, 'anything'),
      ).resolves.toBeUndefined()
    }
    expect(vi.mocked(bridge.startWithComputer).mock.calls).toEqual([
      [true],
      [false],
    ])

    for (const notYesOrNo of ['on', 'true', 1, null, undefined, { on: true }]) {
      await expect(
        handler(CHANNELS.startWithComputer)(own, notYesOrNo),
      ).rejects.toThrow(
        'whether the companion starts with the computer: true or false',
      )
    }
    expect(bridge.startWithComputer).toHaveBeenCalledTimes(2)
  })

  // the working set: which of a project's subprojects the GIS offers
  it('take a project’s id for its subprojects — and nothing else', async () => {
    const { bridge, own, handler } = harness()
    expect(await handler(CHANNELS.subprojects)(own, A_PROJECT)).toEqual([])
    expect(vi.mocked(bridge.subprojects).mock.calls).toEqual([[A_PROJECT]])

    for (const notAProject of [
      '',
      'Test Project',
      42,
      null,
      undefined,
      [A_PROJECT],
      { id: A_PROJECT },
    ]) {
      await expect(
        handler(CHANNELS.subprojects)(own, notAProject),
      ).rejects.toThrow('the id of a project')
    }
    expect(bridge.subprojects).toHaveBeenCalledTimes(1)
  })

  it('take a project’s id and the ids of the subprojects chosen — or null for all — and nothing else', async () => {
    const { bridge, own, handler } = harness()
    const chosen = { chosen: 2, dropped: 5, created: 0 }
    expect(
      await handler(CHANNELS.chooseSubprojects)(own, A_PROJECT, [
        AN_EDIT,
        ANOTHER,
      ]),
    ).toEqual(chosen)
    // null: every subproject, the project whole again; an empty list: none
    expect(
      await handler(CHANNELS.chooseSubprojects)(own, A_PROJECT, null),
    ).toEqual(chosen)
    expect(
      await handler(CHANNELS.chooseSubprojects)(own, A_PROJECT, []),
    ).toEqual(chosen)
    expect(vi.mocked(bridge.chooseSubprojects).mock.calls).toEqual([
      [A_PROJECT, [AN_EDIT, ANOTHER]],
      [A_PROJECT, null],
      [A_PROJECT, []],
    ])

    for (const notAProject of ['Test Project', 42, null, undefined]) {
      await expect(
        handler(CHANNELS.chooseSubprojects)(own, notAProject, null),
      ).rejects.toThrow('the id of a project')
    }
    for (const notIds of [
      undefined,
      'all',
      42,
      {},
      [AN_EDIT, 'no-uuid'],
      [42],
      [null],
      [AN_EDIT, null],
    ]) {
      await expect(
        handler(CHANNELS.chooseSubprojects)(own, A_PROJECT, notIds),
      ).rejects.toThrow(
        'the ids of the subprojects chosen — or null for all of them',
      )
    }
    expect(bridge.chooseSubprojects).toHaveBeenCalledTimes(3)
  })
})
