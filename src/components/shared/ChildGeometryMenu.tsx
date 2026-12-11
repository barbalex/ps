import { useState } from 'react'
import { useLiveQuery } from '@electric-sql/pglite-react'
import {
  Button,
  Menu,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components'
import { useAtomValue } from 'jotai'
import { useIntl } from 'react-intl'
import { FaExchangeAlt, FaFileImport } from 'react-icons/fa'

import { GeometryExport } from './GeometryExport.tsx'
import { GeometryImportDialog } from './GeometryImport.tsx'
import { filterStringFromFilter } from '../../modules/filterStringFromFilter.ts'
import { getPlaceFallbackNames } from '../../modules/placeNameFallback.ts'
import { languageAtom, type TableRowFilter } from '../../store.ts'

type Scope = { owner: 'project' | 'subproject' | 'place'; id: string }
type Target = {
  id: string
  table_name: 'places' | 'actions' | 'checks'
  level: 1 | 2
  level_name: string | null
  project_type: string | null
  label: string | null
  filter: TableRowFilter[] | null
}

const ownerSql = {
  project: `SELECT project_id, 0 AS level FROM projects WHERE project_id = $1`,
  subproject: `SELECT project_id, 0 AS level FROM subprojects WHERE subproject_id = $1`,
  place: `SELECT sp.project_id, p.level FROM places p
    LEFT JOIN places parent ON parent.place_id = p.parent_id
    JOIN subprojects sp ON sp.subproject_id = coalesce(p.subproject_id, parent.subproject_id)
    WHERE p.place_id = $1`,
}

const targetsSql = (owner: Scope['owner']) => `
  WITH scope AS (${ownerSql[owner]})
  SELECT n.name AS id, n.own_table AS table_name, n.own_table_level AS level,
    nullif(to_jsonb(pl)->>('name_plural_' || $2), '') AS level_name, p.type AS project_type,
    coalesce(nullif(to_jsonb(v)->>('name_plural_' || $2), ''), v.label) AS label, v.filter
  FROM scope JOIN projects p USING (project_id)
  CROSS JOIN LATERAL own_vector_layers_needed(scope.project_id) n
  LEFT JOIN place_levels pl ON pl.project_id = scope.project_id AND pl.level = n.own_table_level
  LEFT JOIN table_views v ON v.table_view_id = n.table_view_id
  WHERE (n.own_table = 'places' AND n.own_table_level > scope.level)
     OR (n.own_table IN ('actions', 'checks') AND n.own_table_level >= scope.level)
  ORDER BY level, n.own_table <> 'places', n.own_table, n.table_view_id IS NOT NULL, v.sort, id`

function useChildIds({ owner, id }: Scope, target: Target) {
  const { table_name: table, level } = target
  const isPlace = table === 'places'
  const row = isPlace ? 'p' : 'r'
  const filter = filterStringFromFilter(target.filter ?? [], row)
  const where =
    owner === 'place' ?
      isPlace ? 'p.parent_id = $1'
      : '(p.place_id = $1 OR p.parent_id = $1)'
    : owner === 'subproject' ? 'sp.subproject_id = $1'
    : 'sp.project_id = $1'
  const sql = `SELECT ${row}.${table.slice(0, -1)}_id AS id FROM places p
    ${isPlace ? '' : `JOIN ${table} r ON r.place_id = p.place_id`}
    ${
      owner === 'place' ? '' : (
        `LEFT JOIN places parent ON parent.place_id = p.parent_id
      JOIN subprojects sp ON sp.subproject_id = coalesce(p.subproject_id, parent.subproject_id)`
      )
    }
    WHERE p.level = $2 AND ${where}${filter ? ` AND (${filter})` : ''}`
  return useLiveQuery<{ id: string }>(sql, [id, level])?.rows.map((r) => r.id)
}

function TargetItems({
  scope,
  target,
  label,
  onImport,
}: {
  scope: Scope
  target: Target
  label: string
  onImport: () => void
}) {
  const rowIds = useChildIds(scope, target) ?? []
  const { formatMessage } = useIntl()
  return (
    <MenuGroup aria-label={label}>
      <MenuGroupHeader>{label}</MenuGroupHeader>
      <MenuItem
        disabled={!rowIds.length}
        icon={<FaFileImport />}
        onClick={onImport}
      >
        {formatMessage({
          id: 'geometryImport',
          defaultMessage: 'Geometrien importieren',
        })}
      </MenuItem>
      <GeometryExport
        table={target.table_name}
        rowIds={rowIds}
        submenuLabel={label}
      />
    </MenuGroup>
  )
}

function TargetImport({
  scope,
  target,
  label,
  close,
}: {
  scope: Scope
  target: Target
  label: string
  close: () => void
}) {
  const rowIds = useChildIds(scope, target)
  if (!rowIds) return null
  return (
    <GeometryImportDialog
      target={{ table: target.table_name, rowIds }}
      label={label}
      close={close}
    />
  )
}

export function ChildGeometryMenu(scope: Scope) {
  const language = useAtomValue(languageAtom)
  const { formatMessage } = useIntl()
  const targets = useLiveQuery<Target>(targetsSql(scope.owner), [
    scope.id,
    language,
  ])?.rows
  const [importId, setImportId] = useState<string>()
  if (!targets?.length) return null

  const multipleLevels = targets.some((t) => t.level !== targets[0].level)
  const name = (target: Target) => {
    const levelName =
      target.level_name ??
      getPlaceFallbackNames(target.project_type, target.level, formatMessage)
        .plural
    const tableName =
      target.label ??
      (target.table_name === 'places' ? levelName
      : target.table_name === 'actions' ?
        formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' })
      : formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' }))
    if (!multipleLevels) return tableName
    const prefix = `${target.level} · ${levelName}`
    return target.table_name === 'places' && !target.label ?
        prefix
      : `${prefix}: ${tableName}`
  }
  const title = formatMessage({
    id: 'childGeometryTools',
    defaultMessage:
      'Geometrien der untergeordneten Tabellen importieren oder exportieren',
  })
  const selected = targets.find((target) => target.id === importId)
  return (
    <>
      <Menu positioning={{ autoSize: 'height' }}>
        <MenuTrigger disableButtonEnhancement>
          <Button
            icon={<FaExchangeAlt />}
            aria-label={title}
            title={title}
          />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {targets.map((target) => (
              <TargetItems
                key={`${target.id}:${JSON.stringify(target.filter)}`}
                scope={scope}
                target={target}
                label={name(target)}
                onImport={() => setImportId(target.id)}
              />
            ))}
          </MenuList>
        </MenuPopover>
      </Menu>
      {selected && (
        <TargetImport
          key={`${selected.id}:${JSON.stringify(selected.filter)}`}
          scope={scope}
          target={selected}
          label={name(selected)}
          close={() => setImportId(undefined)}
        />
      )}
    </>
  )
}
