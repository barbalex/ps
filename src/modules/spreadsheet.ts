/**
 * The app's spreadsheet reading and writing: the first sheet of a file in,
 * one file out. Every import and export goes through here, so the library
 * behind it is exchanged in one place.
 *
 * The library (hucre) is loaded on demand, by name — so that the bundler
 * leaves the rest of it out of the chunk — and only once a file is actually
 * read or written. Its chunk, assets/hucre-*.js, is kept out of the precache
 * (vite.config.ts); nothing may import it statically.
 *
 * A spreadsheet holds wall-clock time. A date is read as the day and the time
 * the file shows, on the clock of whoever reads it, and written the same way.
 * That is how observations imported before this module were stored, and it
 * keeps a file meaning the same thing wherever it is opened.
 *
 * Files: xlsx, xlsm, xlsb, xls and ods; csv, tsv and txt are read the way a
 * spreadsheet shows them (numbers, yes/no and dates typed).
 */

/** A cell as the app reads it: what a spreadsheet shows for it. A blank cell is null. */
export type CellValue = string | number | boolean | Date | null

export type SheetFormat = 'csv' | 'xlsx' | 'ods'

/** the files an import takes: what readSheet and readSheetAsText read */
export const spreadsheetFileTypes = '.xlsx,.xlsm,.xlsb,.xls,.ods,.csv,.tsv,.txt'

type Sheet = Awaited<
  ReturnType<(typeof import('hucre'))['read']>
>['sheets'][number]

const mimeTypes: Record<SheetFormat, string> = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
}

// what Excel shows for a cell whose formula failed: no value, to the app
const errors = new Set([
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#GETTING_DATA',
])

const extension = (fileName: string) =>
  fileName.split('.').pop()?.toLowerCase() ?? ''

// a zip (xlsx, xlsm, xlsb, ods) or an OLE2 container (xls) — the whole magic
// number, so that a text beginning with the letters PK stays a text
const isFile = (bytes: Uint8Array) =>
  (bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) ||
  (bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0)

const isBlank = (row: readonly (CellValue | undefined)[]) =>
  row.every((cell) => cell === null || cell === undefined || cell === '')

// as long as the widest row: an ods ends a row at its last value
const withWidth = (rows: CellValue[][]) => {
  const width = rows.reduce((width, row) => Math.max(width, row.length), 0)
  return rows.map((row) => [
    ...row,
    ...Array<null>(width - row.length).fill(null),
  ])
}

// the library reads a date as UTC; the file means it as the time on the clock
const toWallClock = (date: Date) =>
  new Date(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  )

const pad = (number: number, width = 2) => String(number).padStart(width, '0')

/** the first sheet of a binary file, as the library read it */
const readFirstSheet = async (
  bytes: Uint8Array,
  fileName: string,
  maxRows?: number,
): Promise<Sheet | undefined> => {
  const { read, readOds } = await import('hucre')
  // read() knows an ods by a first entry named mimetype, which not every
  // writer puts there — the app's own exports, for one
  const workbook =
    extension(fileName) === 'ods' ?
      await readOds(bytes, { sheets: [0], maxRows })
    : await read(bytes, { sheets: [0], maxRows })
  return workbook.sheets[0]
}

/**
 * The first sheet of a file as rows of values, blank rows left out. A blank
 * cell is null: empty, a failed formula, a formula without a result.
 */
export const readSheet = async (
  data: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<CellValue[][]> => {
  const bytes = new Uint8Array(data)
  if (!isFile(bytes)) {
    const { parseCsv } = await import('hucre')
    // typed as a spreadsheet shows a text, as it always was: 1001 a number,
    // TRUE yes, 2024-01-10 a day — and 007 the number 7, which is why an id
    // with leading zeros still matches the observations imported before
    const cells = parseCsv(bytes, {
      typeInference: true,
      preserveLeadingZeros: false,
      ...(extension(fileName) === 'tsv' && { delimiter: '\t' }),
    })
    return withWidth(
      cells
        .filter((row) => !isBlank(row))
        .map((row) =>
          row.map((cell) =>
            cell === undefined || cell === '' ? null
            : cell instanceof Date ? toWallClock(cell)
            : cell,
          ),
        ),
    )
  }
  const sheet = await readFirstSheet(bytes, fileName)
  // xlsx and xlsm tell a failed formula apart from text; the other formats
  // hand its error over as text
  const typed = sheet?.cells
  return withWidth(
    (sheet?.rows ?? [])
      .map((row, r) =>
        row.map((value, c) => {
          if (
            value === '' ||
            value === null ||
            typed?.get(`${r},${c}`)?.type === 'error'
          )
            return null
          if (typeof value === 'string') return errors.has(value) ? null : value
          return value instanceof Date ? toWallClock(value) : value
        }),
      )
      .filter((row) => !isBlank(row)),
  )
}

/**
 * Rows of values as objects, keyed by the first row. A blank cell is left
 * out; a name that repeats gets a number: name, name_1.
 */
export const sheetToObjects = (
  rows: CellValue[][],
): Record<string, unknown>[] => {
  const headers = rows[0] ?? []
  return rows.slice(1).map((row) => {
    const object: Record<string, unknown> = {}
    const seen = new Map<string, number>()
    headers.forEach((header, column) => {
      if (header === null) return
      const name = String(header)
      const count = seen.get(name) ?? 0
      seen.set(name, count + 1)
      const value = row[column]
      if (value === null || value === undefined) return
      // a column named __proto__ is a property here, not the prototype
      Object.defineProperty(object, count ? `${name}_${count}` : name, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    })
    return object
  })
}

// what a query hands over for a json column with an object in it — and for
// nothing else: a geometry comes as its hex text, a file as its bytes
const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Rows of a query as a sheet: the first row names the columns, in the order
 * of the first row — one that only a later row has follows.
 *
 * A column with a record in it (the data of an observation) is a column per
 * key, named after both — data_date, data_lv95_x —, where the column stood;
 * a key only a later row has follows there. The column itself stays only
 * where a row has anything else in it, a list or a single value.
 */
export const objectsToSheet = (
  records: Record<string, unknown>[],
): unknown[][] => {
  // the keys of a column's records, in the order they came — null where no
  // record is in the column; which keys are known already
  const columns = new Map<string, string[] | null>()
  const known = new Set<string>()
  const other = new Set<string>()
  for (const record of records) {
    for (const [column, value] of Object.entries(record)) {
      if (isRecord(value)) {
        const keys = columns.get(column) ?? []
        columns.set(column, keys)
        for (const key of Object.keys(value)) {
          if (known.has(`${column}\u0000${key}`)) continue
          known.add(`${column}\u0000${key}`)
          keys.push(key)
        }
      } else {
        if (!columns.has(column)) columns.set(column, null)
        if (value !== null && value !== undefined) other.add(column)
      }
    }
  }

  const header: string[] = []
  const body: unknown[][] = records.map(() => [])
  const addColumn = (
    column: string,
    name: string,
    cell: (value: unknown) => unknown,
  ) => {
    header.push(name)
    records.forEach((record, row) =>
      // a column named __proto__ is read as a property only where it is one
      body[row].push(
        cell(Object.hasOwn(record, column) ? record[column] : null),
      ),
    )
  }
  for (const [column, keys] of columns) {
    if (!keys?.length) {
      addColumn(column, column, (value) => value)
      continue
    }
    if (other.has(column))
      addColumn(column, column, (value) => (isRecord(value) ? null : value))
    for (const key of keys)
      addColumn(column, `${column}_${key}`, (value) =>
        isRecord(value) && Object.hasOwn(value, key) ? value[key] : null,
      )
  }
  // no rows, no sheet
  if (records.length === 0) return []
  return [header, ...body]
}

/** the day a date holds in UTC, as yyyy-mm-dd */
const dayText = (date: Date) =>
  `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`

/**
 * A date of a sheet as text: a day as yyyy-mm-dd, a day with a time as
 * yyyy-mm-ddThh:mm:ss with the offset of the clock it was read on.
 */
const dateText = (date: Date): string => {
  const day = dayText(date)
  const hasTime =
    date.getUTCHours() +
    date.getUTCMinutes() +
    date.getUTCSeconds() +
    date.getUTCMilliseconds()
  if (!hasTime) return day
  const minutes = -toWallClock(date).getTimezoneOffset()
  const text =
    date.getUTCSeconds() + date.getUTCMilliseconds() ?
      `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
    : `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  return `${day}T${text}${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`
}

const cellText = (value: CellValue | undefined): string =>
  value === null || value === undefined ? ''
  : value instanceof Date ? dateText(value)
  : typeof value === 'boolean' ?
    value ? 'TRUE'
    : 'FALSE'
  : typeof value === 'string' && errors.has(value) ? ''
  : String(value)

/**
 * The first sheet of a file as text: every cell the way it is displayed.
 * Numbers keep the text a person reads, a date is yyyy-mm-dd — what the
 * strict import of records checks (listRecordImport.ts).
 *
 * A sheet with more than maxRows data rows or maxColumns columns is refused.
 */
export const readSheetAsText = async (
  data: ArrayBuffer,
  fileName: string,
  { maxRows = 10000, maxColumns = 256 } = {},
): Promise<string[][]> => {
  const bytes = new Uint8Array(data)
  // a file that is no spreadsheet file is text, whatever its name says
  const text = /\.(csv|tsv)$/i.test(fileName) || !isFile(bytes)
  const { parseCsv } = await import('hucre')
  const cells: (CellValue | undefined)[][] =
    text ?
      parseCsv(bytes, {
        maxRows: maxRows + 2,
        ...(extension(fileName) === 'tsv' && { delimiter: '\t' }),
      })
    : ((await readFirstSheet(bytes, fileName, maxRows + 2))?.rows ?? [])

  // blank rows at the end are no data
  while (cells.length && isBlank(cells.at(-1)!)) cells.pop()
  const width = cells.reduce((width, row) => Math.max(width, row.length), 0)
  if (cells.length > maxRows + 1 || width > maxColumns)
    throw new Error(`Maximum: ${maxRows} rows × ${maxColumns} columns`)
  if (cells.length === 0) throw new Error('Empty worksheet')

  const rows = cells.map((row) =>
    Array.from({ length: width }, (_, column) => cellText(row[column])),
  )
  const headers = (rows[0] ?? []).map((header) => header.trim())
  if (headers.some((h) => !h) || new Set(headers).size !== headers.length)
    throw new Error('Column headers must be non-empty and unique')
  if (!rows.slice(1).some((row) => row.some((cell) => cell.trim())))
    throw new Error('No data rows')
  return [headers, ...rows.slice(1)]
}

// PGlite hands a date column over as midnight UTC: that is a day, written as
// the day it is. Anything else is a time, written as it reads on the clock
// of whoever exports
const isDay = (date: Date) =>
  date.getUTCHours() +
    date.getUTCMinutes() +
    date.getUTCSeconds() +
    date.getUTCMilliseconds() ===
  0
const timeText = (date: Date) => {
  const day = `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const minutes = date.getHours() * 60 + date.getMinutes()
  const seconds =
    date.getSeconds() + date.getMilliseconds() ?
      `:${pad(date.getSeconds())}`
    : ''
  return `${day} ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}${seconds}`
}

// a text a spreadsheet would take for a formula gets a leading apostrophe,
// so that it is shown as text (CSV injection); a number is left a number
const escapeFormula = (text: string) =>
  (
    /^[=+\-@\t\r\n]/.test(text) &&
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)
  ) ?
    `'${text}`
  : text

/** what a value of a query becomes in a sheet */
const exportCell = (value: unknown): CellValue =>
  value === null || value === undefined ? null
  : typeof value === 'string' ? value
  : typeof value === 'number' ?
    Number.isFinite(value) ?
      value
    : String(value)
  : typeof value === 'boolean' || value instanceof Date ? value
  : typeof value === 'bigint' ? String(value)
    // a list or a record (jsonb, a Postgres array) as its JSON text
  : JSON.stringify(value)

/** Rows as a file of the format, before it is handed to the browser */
export const buildSheetFile = async ({
  rows,
  format,
  sheetName = 'Export',
}: {
  rows: unknown[][]
  format: SheetFormat
  sheetName?: string
}): Promise<{ data: BlobPart; type: string }> => {
  const { writeCsv, writeOds, writeXlsx } = await import('hucre')
  const cells = rows.map((row) => row.map(exportCell))
  if (format === 'csv')
    return {
      // the mark makes Excel read the file as UTF-8
      data: writeCsv(
        cells.map((row) =>
          row.map((cell) =>
            cell instanceof Date ?
              isDay(cell) ? dayText(cell)
              : timeText(cell)
            : typeof cell === 'string' ? escapeFormula(cell)
            : cell,
          ),
        ),
        { bom: true },
      ),
      type: mimeTypes.csv,
    }
  const sheet = {
    name: sheetName,
    rows: cells.map((row) =>
      row.map((cell) => {
        if (!(cell instanceof Date)) return cell
        const withTime = !isDay(cell)
        return {
          // a day is written as it came; a time as the time on the clock
          value:
            withTime ?
              new Date(
                Date.UTC(
                  cell.getFullYear(),
                  cell.getMonth(),
                  cell.getDate(),
                  cell.getHours(),
                  cell.getMinutes(),
                  cell.getSeconds(),
                  cell.getMilliseconds(),
                ),
              )
            : cell,
          style: { numFmt: withTime ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' },
        }
      }),
    ),
  }
  // a copy on a plain ArrayBuffer: what a Blob takes
  return {
    data: new Uint8Array(
      format === 'ods' ?
        await writeOds({ sheets: [sheet] })
      : await writeXlsx({ sheets: [sheet] }),
    ),
    type: mimeTypes[format],
  }
}

/** One sheet of rows as a downloaded file */
export const downloadSheet = async ({
  rows,
  fileName,
  format,
  sheetName,
}: {
  rows: unknown[][]
  fileName: string
  format: SheetFormat
  sheetName?: string
}) =>
  downloadFile(
    await buildSheetFile({ rows, format, sheetName }),
    `${fileName}.${format}`,
  )

const downloadFile = (
  { data, type }: { data: BlobPart; type: string },
  fileName: string,
) => {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // the browser reads the blob after the click, not during it
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
