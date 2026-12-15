/**
 * Columns an import never sends, a project dump's or a user data export's:
 * the validation result and its discussion. They are the server's own on
 * insert. It refuses a discussion that is not restored from the record's
 * history and sets the result anew (rowValidation.sql), so a draft that
 * carried one would fail, and the result would be reset anyway. The records
 * then count as "to validate" again — said to the user, with how many
 * (importProjectDump.ts, importPreflight.ts).
 *
 * The files keep them: a psql restore, under electric.syncing, keeps a
 * validation.
 */
export const VALIDATION_COLUMNS: ReadonlySet<string> = new Set([
  'validation_discussion',
  'validation_state',
  'validation_comment',
  'validation_by',
  'validation_at',
])
