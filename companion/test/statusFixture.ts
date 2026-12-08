import type { AgentStatus } from '../src/agent/protocol.ts'

/**
 * A status as the agent reports one, for tests that have no agent: what a
 * run against the development stack shows once every stage has applied.
 */
export const aStatus = (changes: Partial<AgentStatus> = {}): AgentStatus => ({
  pid: 4242,
  startedAt: '2026-12-05T10:00:00.000Z',
  dataDir: '/home/me/.ps-companion',
  port: 55432,
  paused: false,
  user: { id: '00000000-0000-7000-8000-000000000042', email: 'me@example.com', name: 'Me' },
  sync: {
    stages: 7,
    appliedStages: 7,
    applied: true,
    upToDate: true,
    errors: 0,
    lastError: null,
    restarts: 0,
    retryAt: null,
    refused: null,
  },
  gate: { waitingSince: null, failures: 0, lastFailure: null },
  scope: {
    at: '2026-12-05T10:00:07.000Z',
    pruned: { projects: 0, subprojects: 0, places: 0 },
  },
  edits: { pending: 0, sent: 0, rejected: 0 },
  connections: { activeConnections: 1, queuedQueries: 0, maxConnections: 50 },
  ...changes,
})
