import { readFileSync } from 'node:fs'

/**
 * What SqlInitializer runs, read from its source: the statements of its two
 * paths, by the label each is run under. For tests that keep a second list
 * equal to one of them — by name, where two lists would otherwise drift (the
 * companion's first run is kept the same way, by tests/companionParity).
 */

const component = () =>
  readFileSync(
    new URL('../../src/components/SqlInitializer.tsx', import.meta.url),
    'utf8',
  )

const FIRST_RUN = '// need to create functions, tables and triggers'
const EXISTING_DATABASE =
  '// remove duplicate layer_presentations per vector_layer_id'

/** a path of the component: from its first marker up to its stamp */
const path = (from: string) => {
  const source = component()
  const start = source.indexOf(from)
  const end = source.indexOf('await stamp()', start)
  if (start < 0) throw new Error(`SqlInitializer: "${from}" not found`)
  if (end < 0) throw new Error('SqlInitializer: "await stamp()" not found')
  return source.slice(start, end)
}

/** the text inside the parentheses of a call, from just after its "(" */
const inside = (source: string, open: number) => {
  let depth = 1
  let index = open
  let quote: string | null = null
  for (; index < source.length && depth > 0; index++) {
    const char = source[index]!
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = null
    } else if (char === "'" || char === '`' || char === '"') quote = char
    else if (char === '(') depth++
    else if (char === ')') depth--
  }
  return source.slice(open, index - 1)
}

/** the arguments of a call's text, split at the commas outside brackets */
const argumentsOf = (text: string) => {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = null
    } else if (char === "'" || char === '`' || char === '"') quote = char
    else if (char === '(' || char === '[' || char === '{') depth++
    else if (char === ')' || char === ']' || char === '}') depth--
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index))
      start = index + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((part) => part.trim())
}

/** every exec(…) call of a path: what it runs and the label it is run under */
const execCalls = (source: string) =>
  [...source.matchAll(/(?<![\w.])exec\(/g)].map((match) => {
    const [statement, label] = argumentsOf(
      inside(source, match.index! + match[0].length),
    )
    return { statement: statement!, label: label!.replace(/^'|'$/g, '') }
  })

const sqlFileOf = (label: string): string => {
  if (label === 'postgis extension') return label
  const file = label.match(/^(\w+\.sql)/)?.[1]
  if (file) return file
  // a variable name: immutableDateSql → immutableDate.sql
  const variable = label.match(/^(\w+)Sql\b/)?.[1]
  if (variable) return `${variable[0]!.toLowerCase()}${variable.slice(1)}.sql`
  throw new Error(`SqlInitializer runs "${label}" on a first run`)
}

/** the first run as files, the postgis extension among them, in its order */
export const firstRunFiles = () =>
  execCalls(path(FIRST_RUN)).map(({ label }) => sqlFileOf(label))

/** the geometry repair, a routine and not an sql file: its label in both */
export const GEOMETRY_REPAIR = 'repairNestedGeometries'

/**
 * The existing database's path: what each statement is and its label, the
 * geometry repair last. The initializer swallows a failure and goes on; a
 * list meant to equal it has to know the repair too.
 */
export const existingDatabaseStatements = () => {
  const source = path(EXISTING_DATABASE)
  if (!/await repairNestedGeometries\(db\)/.test(source)) {
    throw new Error('SqlInitializer: the geometry repair not found')
  }
  return [
    ...execCalls(source),
    { statement: GEOMETRY_REPAIR, label: GEOMETRY_REPAIR },
  ]
}

/** the sql sources the component loads up front: by the name each is given */
export const loadedSources = () => {
  const source = component()
  const start = source.indexOf('] = await Promise.all([')
  const names = source
    .slice(source.lastIndexOf('const [', start), start)
    .split('\n')
    .map((line) => line.trim().replace(/,$/, ''))
    .filter((line) => /^[\w]+$/.test(line))
  const block = source.slice(start, source.indexOf('].join', start))
  const files = [
    ...block.matchAll(/import\(`\.\.\/sql\/(\w+)\.sql\?raw`\)/g),
  ].map((match) => `${match[1]}.sql`)
  if (names.length !== files.length + 1) {
    throw new Error(
      `SqlInitializer: ${names.length} names for ${files.length} sql sources and the geometry repair`,
    )
  }
  return Object.fromEntries(
    names.flatMap((name, index) => {
      const file = files[index]
      return file ? [[name, file] as const] : []
    }),
  )
}
