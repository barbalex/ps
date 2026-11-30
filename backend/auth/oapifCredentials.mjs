// Service credentials of the OGC API – Features service: created and revoked
// by a project's designers, checked on every request of the service.
// No Express and no pool here — the store runs on anything with `query`, so
// tests run it against PGlite. backend/auth/oapif.mjs wires it up.
// Server only: nothing in this file reaches the client.

import { createHash, randomBytes } from 'node:crypto'
import { hashPassword, verifyPassword } from '@better-auth/utils/password'

/** how long the answer to a presented credential stays remembered */
export const REMEMBERED_FOR_MS = 5 * 60 * 1000
/** beyond that many remembered credentials the expired ones are dropped */
const REMEMBERED_MAX = 10_000
/** `ps_` and nine random characters: nothing to conflict with, nothing to guess */
const USERNAME_RANDOM_CHARACTERS = 9

export const newSecret = () => randomBytes(32).toString('base64url')

const newUsername = () =>
  `ps_${randomBytes(USERNAME_RANDOM_CHARACTERS).toString('base64url').slice(0, USERNAME_RANDOM_CHARACTERS)}`

/** what a client presents, as the key to remember the answer by: a digest, never the secret */
const digestOf = (username, secret) =>
  createHash('sha256').update(`${username}\n${secret}`).digest('base64')

/** a credential without its hash, as designers see it in the form */
const COLUMNS = `
  SELECT credential_id AS "credentialId", label, username,
         created_by AS "createdBy", created_at AS "createdAt",
         last_used_at AS "lastUsedAt", revoked_at AS "revokedAt"`

/**
 * @typedef {object} CredentialStore
 * @property {(projectId: string) => Promise<object[]>} list a project's credentials, without their hashes
 * @property {(input: { projectId: string, label: string, createdBy: string | null }) => Promise<{ credentialId: string, label: string, username: string, secret: string }>} create the only moment the secret exists
 * @property {(credentialId: string) => Promise<boolean>} revoke true when the credential was active
 * @property {(username: string, secret: string) => Promise<{ credentialId: string, projectId: string } | null>} lookup
 */

/**
 * @param {{ query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>, now?: () => number, rememberedForMs?: number }} options
 * @returns {CredentialStore}
 */
export const createCredentialStore = ({
  query,
  now = Date.now,
  rememberedForMs = REMEMBERED_FOR_MS,
}) => {
  /** digest of what was presented → { credentialId, projectId, until }; projectId is null for a wrong secret */
  const remembered = new Map()

  /** keeps the memory from growing without end under a flood of guesses */
  const remember = (digest, entry) => {
    if (remembered.size >= REMEMBERED_MAX) {
      for (const [key, value] of remembered)
        if (value.until <= now()) remembered.delete(key)
      if (remembered.size >= REMEMBERED_MAX) remembered.clear()
    }
    remembered.set(digest, { ...entry, until: now() + rememberedForMs })
  }

  return {
    async list(projectId) {
      const { rows } = await query(
        `${COLUMNS}
         FROM oapif.project_credentials
         WHERE project_id = $1::uuid
         ORDER BY revoked_at IS NOT NULL, created_at DESC, credential_id`,
        [projectId],
      )
      return rows
    },

    async create({ projectId, label, createdBy }) {
      // a repeat of a random username is next to impossible, and retried
      for (let attempt = 0; ; attempt += 1) {
        const username = newUsername()
        const secret = newSecret()
        try {
          const { rows } = await query(
            `INSERT INTO oapif.project_credentials (project_id, label, username, secret_hash, created_by)
             VALUES ($1::uuid, $2, $3, $4, $5)
             RETURNING credential_id AS "credentialId"`,
            [projectId, label, username, await hashPassword(secret), createdBy],
          )
          return { credentialId: rows[0].credentialId, label, username, secret }
        } catch (error) {
          if (error?.code !== '23505' || attempt >= 2) throw error
        }
      }
    },

    async revoke(credentialId) {
      const { rows } = await query(
        `UPDATE oapif.project_credentials SET revoked_at = now()
         WHERE credential_id = $1::uuid AND revoked_at IS NULL
         RETURNING credential_id`,
        [credentialId],
      )
      // what was verified so far stops counting at once
      for (const [digest, entry] of remembered)
        if (entry.credentialId === credentialId) remembered.delete(digest)
      return rows.length > 0
    },

    async lookup(username, secret) {
      const digest = digestOf(username, secret)
      const known = remembered.get(digest)
      if (known && known.until > now()) return known.projectId ? known : null

      const { rows } = await query(
        `SELECT credential_id AS "credentialId", project_id AS "projectId", secret_hash AS "secretHash"
         FROM oapif.project_credentials
         WHERE username = $1 AND revoked_at IS NULL`,
        [username],
      )
      const row = rows[0]
      const valid = row ? await verifyPassword(row.secretHash, secret) : false
      remember(
        digest,
        valid ?
          { credentialId: row.credentialId, projectId: row.projectId }
        : { credentialId: row?.credentialId ?? null, projectId: null },
      )
      if (valid) {
        // at most once a minute per credential: a busy GIS client asks often
        await query(
          `UPDATE oapif.project_credentials SET last_used_at = now()
           WHERE credential_id = $1::uuid
             AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
          [row.credentialId],
        ).catch(() => {})
      }
      return valid ? { credentialId: row.credentialId, projectId: row.projectId } : null
    },
  }
}
