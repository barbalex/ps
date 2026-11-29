import { beforeEach, describe, expect, it } from 'vitest'

import {
  passkeyPromptDeclinedRecently,
  rememberPasskeyPromptDeclined,
} from '../src/modules/passkeyPromptDismissal.ts'

const memoryStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => void entries.delete(key),
    setItem: (key, value) => void entries.set(key, value),
  }
}

const DAY = 24 * 60 * 60 * 1000

describe('passkey prompt dismissal', () => {
  let storage: Storage
  beforeEach(() => {
    storage = memoryStorage()
  })

  it('asks until declined', () => {
    expect(passkeyPromptDeclinedRecently('u1', storage)).toBe(false)
  })

  it('stays quiet for a week after declining, for that account only', () => {
    rememberPasskeyPromptDeclined('u1', storage, 1_000)
    expect(passkeyPromptDeclinedRecently('u1', storage, 1_000 + 6 * DAY)).toBe(
      true,
    )
    expect(passkeyPromptDeclinedRecently('u2', storage, 1_000 + 6 * DAY)).toBe(
      false,
    )
    expect(passkeyPromptDeclinedRecently('u1', storage, 1_000 + 7 * DAY)).toBe(
      false,
    )
  })

  it('asks again when the stored note is unreadable', () => {
    storage.setItem('passkeyPromptDismissed', '{not json')
    expect(passkeyPromptDeclinedRecently('u1', storage)).toBe(false)
  })
})
