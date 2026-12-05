import { expect, it } from 'vitest'

import { whereNext } from '../src/modules/whereNext.ts'

// Where a signed-in user goes on: this app's paths, the auth server's
// request, and nothing else.

const origins = {
  app: 'https://promote-species.app',
  auth: 'https://auth.promote-species.app',
}

it('takes the paths of this app', () => {
  for (const to of [
    '/data/projects',
    '/data/projects?onlyForm=false',
    '/data/projects#top',
  ])
    expect(whereNext(to, origins)).toEqual({ kind: 'inApp', to })
  // the same, spelled out
  expect(
    whereNext('https://promote-species.app/data/projects?x=1#y', origins),
  ).toEqual({ kind: 'inApp', to: '/data/projects?x=1#y' })
})

it('hands over to the auth server, and to nobody else', () => {
  const asked =
    'https://auth.promote-species.app/auth/desktop/authorize?client_id=ps-companion&state=abc'
  expect(whereNext(asked, origins)).toEqual({
    kind: 'handOver',
    url: new URL(asked),
  })
  for (const other of [
    'https://evil.example/',
    // look-alikes
    'https://auth.promote-species.app.evil.example/',
    'https://auth.promote-species.app@evil.example/',
    'https://evil.example/?next=https://auth.promote-species.app/',
    // this app on another scheme or port is not this app
    'http://promote-species.app/',
    'https://promote-species.app:8443/',
    'javascript:alert(1)',
    'data:text/html,hi',
  ])
    expect(whereNext(other, origins)).toBeNull()
})

it('refuses what only looks like a path', () => {
  for (const sneaky of [
    '//evil.example/',
    '/\\evil.example/',
    '\\\\evil.example\\',
    'evil.example',
    'https:evil.example',
  ])
    expect(whereNext(sneaky, origins)).toBeNull()
})

it('goes with whatever origins it is given', () => {
  const local = {
    app: 'http://localhost:5176',
    auth: 'http://localhost:3003',
  }
  expect(
    whereNext('http://localhost:3003/auth/desktop/authorize?x=1', local),
  ).toMatchObject({ kind: 'handOver' })
  expect(
    whereNext('https://auth.promote-species.app/auth/desktop/authorize', local),
  ).toBeNull()
  // an origin that is no address sends nobody anywhere
  expect(whereNext('/data/projects', { app: '', auth: 'x' })).toEqual({
    kind: 'inApp',
    to: '/data/projects',
  })
  expect(
    whereNext('http://localhost:3003/x', { app: '', auth: 'x' }),
  ).toBeNull()
})
