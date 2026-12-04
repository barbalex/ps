#!/usr/bin/env node
// Server-side changes for the experiment: moves one demo place back and
// forth through the server's geometry import, as a user's edit in another
// browser would. Electric delivers each change to the experiment server.
//
//   node server-change.mjs [--count 12] [--every 400] [--place <uuid>]
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index === -1 ? fallback : args[index + 1]
}
const count = Number(option('--count', 12))
const every = Number(option('--every', 400))
const place = option('--place', '018e03f8-c707-7485-9ec9-84067c4623cf')

const AUTH = process.env.PS_AUTH_URL ?? 'http://localhost:3003'
const POSTGREST = process.env.PS_POSTGREST_URL ?? 'http://localhost:3002'
const ORIGIN = process.env.PS_APP_ORIGIN ?? 'http://localhost:5176'
const EMAIL = process.env.PS_EMAIL ?? 'test@test.ch'
const PASSWORD = process.env.PS_PASSWORD ?? 'test-test-2026'

const signIn = await fetch(`${AUTH}/auth/sign-in/email`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
})
if (!signIn.ok) throw new Error(`sign-in failed: ${signIn.status}`)
const cookie = signIn.headers
  .getSetCookie()
  .map((line) => line.split(';')[0])
  .join('; ')
const { token } = await (
  await fetch(`${AUTH}/auth/postgrest-token`, {
    headers: { Cookie: cookie, Origin: ORIGIN },
  })
).json()

// the place's original position; read from the experiment's SQL-free source:
// two positions around it, the original one last
const original = { type: 'Point', coordinates: [8.596802, 47.544638] }
const other = { type: 'Point', coordinates: [8.596802, 47.544738] }

for (let index = 0; index < count; index += 1) {
  const last = index === count - 1
  const geometry =
    last ? original
    : index % 2 === 0 ? other
    : original
  const response = await fetch(`${POSTGREST}/rpc/import_own_geometries`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      p_table: 'places',
      p_rows: { [place]: [geometry] },
      p_mode: 'replace',
    }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(
      `change ${index + 1} failed: ${response.status} ${body.message ?? ''}`,
    )
  }
  console.log(
    `${new Date().toISOString().slice(11, 23)} change ${index + 1}/${count} ${last ? '(back to the original)' : ''}`,
  )
  if (!last) await new Promise((resolve) => setTimeout(resolve, every))
}
