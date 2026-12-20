/**
 * Validators of what comes from outside the app's types — a view a browser
 * kept, a dump file, the server's answer — in plain code, as the routes'
 * search params are checked (src/routes/data/route.tsx): a schema library
 * was loaded with the map for three shapes.
 *
 * A definition says where a value is not what it asks, in words a notice can
 * show, and `null` where the value is one.
 */

export type Validator<T> = {
  /** whether the value is one */
  allows: (value: unknown) => value is T
  /** the value itself — or an error saying where it is not one */
  assert: (value: unknown) => T
}

/** where a value is not what a definition asks: null where it is one */
export type Problem = (value: unknown) => string | null

export const validator = <T>(problem: Problem): Validator<T> => ({
  allows: (value): value is T => problem(value) === null,
  assert: (value) => {
    const found = problem(value)
    if (found !== null) throw new Error(found)
    return value as T
  },
})

/** what `typeof` calls an object: an object or an array */
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** a number that is not NaN */
export const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && !Number.isNaN(value)

/** a key's value as a problem names it — `missing` where there is no such key */
export const was = (object: Record<string, unknown>, key: string): string =>
  key in object ? describe(object[key]) : 'missing'

/** the value as a problem names it */
export const describe = (value: unknown): string => {
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return String(value)
  return Array.isArray(value) ? 'an array' : 'an object'
}
