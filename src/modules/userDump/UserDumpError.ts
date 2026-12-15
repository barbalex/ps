/**
 * Why an import of a user data export did not happen.
 *
 * - `invalid`: not a file this app wrote
 * - `offline`: the upload needs the server
 * - `upgrade`: the data model of the file could not be brought up to date —
 *   nothing was written
 * - `server`: the server refused or failed; what it had got was removed again
 */
export class UserDumpError extends Error {
  constructor(
    public readonly reason: 'invalid' | 'offline' | 'upgrade' | 'server',
    message: string,
  ) {
    super(message)
  }
}
