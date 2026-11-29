// "Passkey einrichten?": the prompt is not shown again for a while after it
// was declined, per account and on this device only
const KEY = 'passkeyPromptDismissed'
const ASK_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000

type Dismissal = { userId: string; at: number }

const read = (storage: Storage): Dismissal | null => {
  try {
    const raw = storage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return (
        parsed &&
          typeof parsed === 'object' &&
          typeof (parsed as Dismissal).userId === 'string' &&
          typeof (parsed as Dismissal).at === 'number'
      ) ?
        (parsed as Dismissal)
      : null
  } catch {
    return null
  }
}

export const passkeyPromptDeclinedRecently = (
  userId: string,
  storage: Storage,
  now = Date.now(),
): boolean => {
  const dismissal = read(storage)
  return dismissal?.userId === userId && now - dismissal.at < ASK_AGAIN_AFTER_MS
}

export const rememberPasskeyPromptDeclined = (
  userId: string,
  storage: Storage,
  now = Date.now(),
) => {
  try {
    storage.setItem(KEY, JSON.stringify({ userId, at: now }))
  } catch {
    // private mode or no space: the prompt then comes back next time
  }
}
