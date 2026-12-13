// this _could_ be always the same? Maybe we can move this to the shared folder
export const excludedDisplayFields = new Set(['sys_period', 'created_at'])

export const excludedRestoreFields = new Set([
  'place_id',
  'subproject_id',
  'label',
  'created_at',
  'updated_at',
  'updated_by',
  'validation_state',
  'validation_comment',
  'validation_by',
  'validation_at',
  'validation_discussion',
  'bbox',
  'deleted',
])

export const preferredOrder = [
  'level',
  'name',
  'since',
  'until',
  'relevant_for_reports',
  'data',
]
