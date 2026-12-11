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

import { GeometryExport } from '../../components/shared/GeometryExport.tsx'
import { GeometryImportDialog } from '../../components/shared/GeometryImport.tsx'
import { filterStringFromFilter } from '../../modules/filterStringFromFilter.ts'
import { languageAtom, type TableRowFilter } from '../../store.ts'

type Target = {
  id: string
  table_name: 'actions' | 'checks'
  label: string | null
  filter: TableRowFilter[] | null
}

// Menu entries follow the place configuration, not the current user's list filters.
const targetsSql = `
  WITH level AS (
    SELECT pl.* FROM places p
    LEFT JOIN places parent ON parent.place_id = p.parent_id
    JOIN subprojects sp ON sp.subproject_id = coalesce(p.subproject_id, parent.subproject_id)
    JOIN place_levels pl ON pl.project_id = sp.project_id AND pl.level = p.level
    WHERE p.place_id = $1 AND p.level = 2
  )
  SELECT t.name AS id, t.name AS table_name, NULL::text AS label, NULL::jsonb AS filter, 0 AS sort
  FROM level, LATERAL (VALUES ('actions', actions), ('checks', checks)) AS t(name, enabled)
  WHERE enabled
  UNION ALL
  SELECT v.table_view_id::text, v.table_name::text,
    coalesce(nullif(to_jsonb(v)->>('name_plural_' || $2), ''), v.label), v.filter, v.sort
  FROM level JOIN table_views v USING (project_id)
  WHERE v.table_name IN ('actions', 'checks') AND level.table_views -> v.table_view_id::text = 'true'::jsonb
  ORDER BY table_name, sort, id`

function useChildIds(placeId: string, target: Target) {
  const where = filterStringFromFilter(target.filter ?? [])
  const sql = `SELECT ${target.table_name === 'actions' ? 'action_id' : 'check_id'} AS id
    FROM ${target.table_name} WHERE place_id = $1${where ? ` AND (${where})` : ''}`
  return useLiveQuery<{ id: string }>(sql, [placeId])?.rows.map((r) => r.id)
}

function TargetItems({
  placeId,
  target,
  label,
  onImport,
}: {
  placeId: string
  target: Target
  label: string
  onImport: () => void
}) {
  const rowIds = useChildIds(placeId, target) ?? []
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
  placeId,
  target,
  label,
  close,
}: {
  placeId: string
  target: Target
  label: string
  close: () => void
}) {
  const rowIds = useChildIds(placeId, target)
  if (!rowIds) return null
  return (
    <GeometryImportDialog
      target={{ table: target.table_name, rowIds }}
      label={label}
      close={close}
    />
  )
}

export function ChildGeometryMenu({ placeId }: { placeId: string }) {
  const language = useAtomValue(languageAtom)
  const { formatMessage } = useIntl()
  const targets = useLiveQuery<Target>(targetsSql, [placeId, language])?.rows
  const [importId, setImportId] = useState<string>()
  if (!targets?.length) return null

  const name = (target: Target) =>
    target.label ??
    (target.table_name === 'actions' ?
      formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' })
    : formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' }))
  const title = formatMessage({
    id: 'childGeometryTools',
    defaultMessage:
      'Geometrien der untergeordneten Tabellen importieren oder exportieren',
  })
  const selected = targets.find((target) => target.id === importId)
  return (
    <>
      <Menu>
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
                placeId={placeId}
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
          placeId={placeId}
          target={selected}
          label={name(selected)}
          close={() => setImportId(undefined)}
        />
      )}
    </>
  )
}
