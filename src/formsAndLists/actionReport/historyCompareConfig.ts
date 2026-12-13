export const excludedDisplayFields = new Set(['sys_period', 'created_at'])

export const excludedRestoreFields = new Set([
  'place_action_report_id',
  'place_id',
  'label',
  'sys_period',
  'created_at',
  'updated_at',
  'updated_by',
  'validation_state',
  'validation_comment',
  'validation_by',
  'validation_at',
  'validation_discussion',
  'deleted',
])

export const preferredOrder = ['year', 'data']
