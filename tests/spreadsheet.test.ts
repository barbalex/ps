import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  buildSheetFile,
  readSheet,
  sheetToObjects,
} from '../src/modules/spreadsheet.ts'
import { readRecordSheet } from '../src/modules/listRecordImport.ts'

// The fixtures were written once with SheetJS 0.20.3, a writer other than the
// library under test (which does not write xls and xlsb): cells.{xlsx,xlsm,
// xlsb,xls}; cells.ods with hucre. 45301 is 2024-01-10, 45306 is 2024-01-15,
// .5 is noon.
const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`./fixtures/spreadsheet/${name}`, import.meta.url)),
  )
const bytes = (text: string) => new TextEncoder().encode(text)
const utf16le = (text: string) =>
  new Uint8Array(
    [...text].flatMap((character) => {
      const code = character.charCodeAt(0)
      return [code & 255, code >> 8]
    }),
  )
const file = (name: string, content: string | Uint8Array) =>
  new File(
    [typeof content === 'string' ? content : new Uint8Array(content)],
    name,
  )

// A spreadsheet holds wall-clock time: a date cell is the day the file shows,
// at midnight on the clock of whoever reads it (a CI runs in UTC)
const day = new Date(2024, 0, 10)
const otherDay = new Date(2024, 0, 15)
const noon = new Date(2024, 0, 10, 12)
const pad = (number: number, width = 2) => String(number).padStart(width, '0')
const offset = (date: Date) => {
  const minutes = -date.getTimezoneOffset()
  return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`
}
const localText = (date: Date) =>
  `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`

const headers = [
  'name',
  'n',
  'price',
  'big',
  'code',
  'ok',
  'no',
  'day_de',
  'day_us',
  'noon',
  'blank',
  'spaced',
  'cached',
  'uncached',
  'error',
  'empty_text',
]

it('reads the first sheet of the binary formats with its values', async () => {
  const first = {
    name: 'Ände"',
    n: 2025,
    price: 1.5,
    big: 12345678901234,
    code: '003',
    ok: true,
    no: false,
    day_de: day,
    day_us: otherDay,
    noon,
    spaced: '  spaced  ',
    cached: 2,
  }
  const rest = [
    { name: 'Larus', code: '007' },
    { name: 'third', n: -7 },
  ]
  for (const name of ['cells.xlsx', 'cells.xlsm', 'cells.xlsb', 'cells.xls']) {
    expect(sheetToObjects(await readSheet(fixture(name), name)), name).toEqual([
      first,
      ...rest,
    ])
  }
  const { cached, ...plain } = first
  expect(
    sheetToObjects(await readSheet(fixture('cells.ods'), 'cells.ods')),
  ).toEqual([plain, ...rest])
})

it('types a text file the way a spreadsheet shows it', async () => {
  const values =
    'name,n,price,big,code,ok,when,note\nAbies alba,1001,1.5,12345678901234,003,TRUE,2024-01-10,"a,b"\nLarus,1e3,-5,7,007,FALSE,15.01.2024,x\n\nThird,1.10,,,true,,\n'
  expect(await readSheet(bytes(values), 'values.csv')).toEqual([
    ['name', 'n', 'price', 'big', 'code', 'ok', 'when', 'note'],
    ['Abies alba', 1001, 1.5, 12345678901234, 3, true, day, 'a,b'],
    ['Larus', 1000, -5, 7, 7, false, '15.01.2024', 'x'],
    ['Third', 1.1, null, null, true, null, null, null],
  ])
  expect(
    await readSheet(
      bytes('name\tn\tcode\nAbies alba\t1001\t003\n'),
      'values.tsv',
    ),
  ).toEqual([
    ['name', 'n', 'code'],
    ['Abies alba', 1001, 3],
  ])
  // blank lines are left out, an empty field is a blank cell
  expect(
    sheetToObjects(
      await readSheet(bytes('name,n,note\nA,1,\n\nB,,x\n'), 'gaps.csv'),
    ),
  ).toEqual([
    { name: 'A', n: 1 },
    { name: 'B', note: 'x' },
  ])
  // semicolons, as a Swiss Excel writes them; a decimal comma is no thousands
  // separator, so 1,5 stays the text it is
  expect(await readSheet(bytes('name;x;y\nA;"1,5";2,0\n'), 'de.csv')).toEqual([
    ['name', 'x', 'y'],
    ['A', '1,5', '2,0'],
  ])
  // a byte-order mark is not part of the first name, in UTF-8 and in UTF-16
  expect(
    sheetToObjects(
      await readSheet(
        new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('name,n\nÄ,1\n')]),
        'bom.csv',
      ),
    ),
  ).toEqual([{ name: 'Ä', n: 1 }])
  expect(
    sheetToObjects(
      await readSheet(
        new Uint8Array([0xff, 0xfe, ...utf16le('name,n\nÄ,1\n')]),
        'utf16.csv',
      ),
    ),
  ).toEqual([{ name: 'Ä', n: 1 }])
  // a text beginning with the letters PK is no zip file, whatever its name
  expect(
    sheetToObjects(await readSheet(bytes('PK,name\n1,A\n'), 'pk.txt')),
  ).toEqual([{ PK: 1, name: 'A' }])
})

it('reads a record sheet as text and refuses what it cannot import', async () => {
  expect(
    await readRecordSheet(
      file('sites.csv', 'name,start_year,site_code\nZürich,2025,003\n'),
    ),
  ).toEqual([
    ['name', 'start_year', 'site_code'],
    ['Zürich', '2025', '003'],
  ])
  expect(await readRecordSheet(file('pk.txt', 'PK,name\n1,A\n'))).toEqual([
    ['PK', 'name'],
    ['1', 'A'],
  ])
  expect(
    await readRecordSheet(file('q.csv', 'a,b,c\n1,"x\ny","say ""hi"""\n')),
  ).toEqual([
    ['a', 'b', 'c'],
    ['1', 'x\ny', 'say "hi"'],
  ])
  expect(await readRecordSheet(file('t.tsv', 'name\tn\nA\t1\n'))).toEqual([
    ['name', 'n'],
    ['A', '1'],
  ])
  expect(await readRecordSheet(file('de.csv', 'name;x\nA;1\n'))).toEqual([
    ['name', 'x'],
    ['A', '1'],
  ])

  const sheet = await readRecordSheet(file('cells.xlsx', fixture('cells.xlsx')))
  expect(sheet[0]).toEqual(headers)
  expect(sheet[1]).toEqual([
    'Ände"',
    '2025',
    '1.5',
    '12345678901234',
    '003',
    'TRUE',
    'FALSE',
    '2024-01-10',
    '2024-01-15',
    `2024-01-10T12:00${offset(noon)}`,
    '',
    '  spaced  ',
    '2',
    '',
    '',
    '',
  ])
  expect(sheet.slice(2)).toEqual([
    ['Larus', '', '', '', '007', ...Array(11).fill('')],
    Array(16).fill(''),
    ['third', '-7', ...Array(14).fill('')],
  ])

  await expect(readRecordSheet(file('e.csv', 'name\n'))).rejects.toThrow(
    'No data rows',
  )
  await expect(
    readRecordSheet(file('h.csv', 'name,name\nA,B\n')),
  ).rejects.toThrow('unique')
  const wide = `name,${Array.from({ length: 257 }, (_, i) => `c${i}`).join(',')}\nr,${Array(257).fill('1').join(',')}`
  await expect(readRecordSheet(file('wide.csv', wide))).rejects.toThrow(
    'Maximum: 10000 rows × 256 columns',
  )
  const long = `name,n\n${Array.from({ length: 10001 }, (_, i) => `r${i},${i}`).join('\n')}`
  await expect(readRecordSheet(file('long.csv', long))).rejects.toThrow(
    'Maximum: 10000 rows × 256 columns',
  )
  // at the limits the sheet is read
  const fitting =
    `name,${Array.from({ length: 255 }, (_, i) => `c${i}`).join(',')}\n` +
    Array.from(
      { length: 10000 },
      (_, i) => `r${i},${Array(255).fill('1').join(',')}`,
    ).join('\n')
  expect((await readRecordSheet(file('fitting.csv', fitting))).length).toBe(
    10001,
  )
})

it('numbers repeated names and keeps __proto__ a property', () => {
  const [first, second] = sheetToObjects([
    ['name', 'extra', 'name', null, '__proto__'],
    ['A', 1, 'B', 2, 'x'],
    ['C', null, null, 3, null],
  ])
  const { ['__proto__']: proto, ...fields } = first
  expect(fields).toEqual({ name: 'A', extra: 1, name_1: 'B' })
  expect(proto).toBe('x')
  expect(Object.hasOwn(first, '__proto__')).toBe(true)
  expect(Object.getPrototypeOf(first)).toBe(Object.prototype)
  expect(second).toEqual({ name: 'C' })
  expect(({} as Record<string, unknown>).polluted).toBeUndefined()
})

it('builds the export files', async () => {
  const date = new Date(Date.UTC(2025, 0, 31))
  const time = new Date('2025-01-31T11:30:00.000Z')
  const rows = [
    ['name', 'n', 'ok', 'd', 't', 'formula', 'neg', 'code', 'num'],
    ['Abies alba', 12, true, date, time, '=1+1', -5, '007', '1.50'],
    ['Larus', 1.5, false, null, null, '@x', 0.30000000000000004, 'x', ''],
  ]
  // UTF-8 with its mark, lines as CRLF, a day as yyyy-mm-dd and a time as it
  // reads on the clock of whoever exports, a text Excel would take for a
  // formula marked as text
  const csv = await buildSheetFile({ rows, format: 'csv' })
  expect(csv.data).toBe(
    `\ufeffname,n,ok,d,t,formula,neg,code,num\r\nAbies alba,12,true,2025-01-31,${localText(time)},'=1+1,-5,007,1.50\r\nLarus,1.5,false,,,'@x,0.30000000000000004,x,`,
  )

  for (const format of ['xlsx', 'ods'] as const) {
    const built = await buildSheetFile({ rows, format })
    const data = built.data as Uint8Array
    expect([...data.slice(0, 2)]).toEqual([0x50, 0x4b])
    // the day comes back as that day, at midnight on the clock; a time as the
    // same instant it was
    expect(
      sheetToObjects(await readSheet(data, `x.${format}`)),
      format,
    ).toEqual([
      {
        name: 'Abies alba',
        n: 12,
        ok: true,
        d: new Date(2025, 0, 31),
        t: time,
        formula: '=1+1',
        neg: -5,
        code: '007',
        num: '1.50',
      },
      {
        name: 'Larus',
        n: 1.5,
        ok: false,
        formula: '@x',
        neg: 0.30000000000000004,
        code: 'x',
      },
    ])
  }
})

it('writes records, lists and long texts as they are', async () => {
  const long = 'x'.repeat(40000)
  const rows = [
    ['record', 'list', 'long'],
    [{ a: 1, b: [2] }, [1, 2], long],
    [null, null, ''],
  ]
  // reading leaves a blank row out
  const expected = [
    ['record', 'list', 'long'],
    ['{"a":1,"b":[2]}', '[1,2]', long],
  ]
  for (const format of ['xlsx', 'ods'] as const) {
    const built = await buildSheetFile({ rows, format, sheetName: 'Records' })
    expect(
      await readSheet(built.data as Uint8Array, `x.${format}`),
      format,
    ).toEqual(expected)
  }
  expect((await buildSheetFile({ rows, format: 'csv' })).data).toBe(
    `\ufeffrecord,list,long\r\n"{""a"":1,""b"":[2]}","[1,2]",${long}\r\n,,`,
  )
})
