// Recreates the dev stack's Electric container without its shape-store
// volume, and polls until it is healthy so a client logging in right after
// gets the new dataset.
//
// Necessary after seeds ran under electric.syncing (a plain restart is NOT
// enough): the electric_state volume preserves shape handles, and clients
// resume them — Electric then answers "up to date" while the shapes still
// reflect the pre-import dataset (the seeds ran under electric.syncing,
// which Electric deliberately ignores). Without the volume every handle is
// gone and every client re-snapshots from scratch.
//
// Dev stack only (it starts backend-dev/docker-compose.yml). Production
// recreates its container the same way by hand when a seed ran under
// electric.syncing (CLAUDE.md, "apflora species on the public backend").

import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`Failed: ${command} ${args.join(' ')}`)
    process.exit(result.status ?? 1)
  }
}

/** Removes the Electric container and its state volume, starts a fresh one. */
export const recreateElectric = () => {
  const container = process.env.PS_ELECTRIC_CONTAINER ?? 'ps_electric'
  const volume = process.env.PS_ELECTRIC_VOLUME ?? 'ps_electric_state'
  console.log('\nRecreating Electric without its shape-store volume ...')
  // the container must be removed for the volume to become removable;
  // docker compose then recreates it fresh (without the old volume)
  run('docker', ['rm', '-f', container])
  spawnSync('docker', ['volume', 'rm', volume], { stdio: 'inherit' })
  run('docker', [
    'compose',
    '-f',
    join(projectRoot, 'backend-dev', 'docker-compose.yml'),
    'up',
    '-d',
    'electric',
  ])
  for (let i = 0; i < 30; i++) {
    const health = spawnSync(
      'docker',
      ['inspect', '-f', '{{.State.Health.Status}}', container],
      { encoding: 'utf8' },
    )?.stdout?.trim()
    if (health === 'healthy') break
    spawnSync('sleep', ['2'])
  }
  console.log('Electric is back — stale shape snapshots are gone')
}
