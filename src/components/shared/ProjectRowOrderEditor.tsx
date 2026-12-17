import { useIntl } from 'react-intl'

import { useRowOrderOptions } from './useRowOrderOptions.tsx'
import { RowOrderEditor } from './RowOrderEditor.tsx'
import type { FieldChangeHandler } from './fieldChange.ts'
import { projectOrderColumn, type DatedTable } from '../../modules/rowOrder.ts'

type Props = {
  projectId: string
  table: DatedTable
  value: string | null
  onChange: FieldChangeHandler
  validation?: { state: 'error'; message: string }
}

/**
 * The order a project designs for one of its dated tables: what the tree,
 * the list and the previous and next arrows follow.
 */
export const ProjectRowOrderEditor = ({
  projectId,
  table,
  value,
  onChange,
  validation,
}: Props) => {
  const { formatMessage } = useIntl()
  const { sortOptions } = useRowOrderOptions(projectId, table)

  return (
    <RowOrderEditor
      options={sortOptions}
      name={projectOrderColumn(table)}
      value={value}
      emptyHint={formatMessage({
        id: 'rowOrderNewestFirst',
        defaultMessage: 'Ohne Auswahl ist der neueste Eintrag zuoberst.',
      })}
      onChange={onChange}
      validation={validation}
    />
  )
}
