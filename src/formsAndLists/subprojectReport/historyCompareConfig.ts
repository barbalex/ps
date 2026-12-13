export const excludedDisplayFields = new Set(['sys_period', 'created_at'])

export const excludedRestoreFields = new Set([
  'subproject_report_id',
  'subproject_id',
  'label',
  'sys_period',
  'created_at',
  'updated_at',
  'updated_by',
  'deleted',
  'validation_state',
  'validation_comment',
  'validation_by',
  'validation_at',
  'validation_discussion',
])

export const preferredOrder = ['year', 'data']
