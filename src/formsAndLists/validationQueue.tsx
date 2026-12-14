'use no memo'

import { useRef } from 'react'
import { Link, useLocation, useParams } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Field, Input, Select } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { ListHeader } from '../components/ListHeader.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { Section } from '../components/shared/Section.tsx'
import { ValidationMarks } from '../components/shared/ValidationMarks.tsx'
import { ValidationRecordsBulkButton } from '../components/shared/ValidationBulkButton.tsx'
import { useValidationQueue } from '../modules/useValidationQueue.ts'
import { validationRecordUrl } from '../modules/validationQueue.ts'
import type { ValidationTable } from '../modules/validationAccess.ts'
import {
  useValidationScopeNavData,
  type ValidationScopeParams,
} from '../modules/useValidationScopeNavs.ts'
import styles from './validationQueue.module.css'

export const ScopedValidationQueue = () => {
  const params = useParams({ strict: false }) as ValidationScopeParams
  const { loading, scope, navData } = useValidationScopeNavData(params)
  if (loading) return <Loading />
  if (!scope) return <p role="alert">{navData.label}</p>
  return <ValidationQueue scope={{ ...params, title: scope.title }} />
}

export const InlineValidationQueue = ({
  params,
  parentUrl,
}: {
  params: ValidationScopeParams
  parentUrl: string
}) => {
  const { pathname } = useLocation()
  const { scope, loading, navData } = useValidationScopeNavData(params)
  const open = pathname.replace(/\/$/, '') === navData.ownUrl
  if (!scope) {
    if (!open) return null
    return loading ? <Loading /> : <p role="alert">{navData.label}</p>
  }
  return (
    <Section
      title={scope.label}
      parentUrl={parentUrl}
      listUrl={navData.ownUrl}
      isOpen={open}
    >
      {open && (
        <ValidationQueue
          scope={{ ...params, title: scope.title }}
          inline
        />
      )}
    </Section>
  )
}

export const ValidationQueue = ({
  scope,
  inline = false,
}: {
  scope?: ValidationScopeParams & { title: string }
  inline?: boolean
}) => {
  const { subprojectId } = useParams({ strict: false })
  const { formatMessage } = useIntl()
  const { result, filter, text, setState, setTable, setText } =
    useValidationQueue(
      subprojectId,
      scope?.validationScope,
      scope?.goalId ?? scope?.placeId2 ?? scope?.placeId,
    )
  const rows = result?.rows ?? []
  const title =
    scope?.title ??
    formatMessage({
      id: 'validationQueueTitle',
      defaultMessage: 'Validierungsliste',
    })
  const tableLabels: Record<ValidationTable, string> = {
    goals: formatMessage({ id: '3srcwg', defaultMessage: 'Ziele' }),
    goal_reports: formatMessage({
      id: 'SmwFfB',
      defaultMessage: 'Ziel-Berichte',
    }),
    subproject_reports: formatMessage({
      id: 'validationSubprojectReports',
      defaultMessage: 'Teilprojekt-Berichte',
    }),
    places: formatMessage({
      id: 'validationQueuePlaces',
      defaultMessage: 'Orte',
    }),
    checks: formatMessage({
      id: 'validationQueueChecks',
      defaultMessage: 'Kontrollen',
    }),
    actions: formatMessage({
      id: 'validationQueueActions',
      defaultMessage: 'Massnahmen',
    }),
    check_reports: formatMessage({
      id: 'bCSxTz',
      defaultMessage: 'Kontroll-Berichte',
    }),
    action_reports: formatMessage({
      id: 'mARBts',
      defaultMessage: 'Massnahmen-Berichte',
    }),
    observations: formatMessage({
      id: 'validationQueueObservations',
      defaultMessage: 'Beobachtungen',
    }),
  }
  const scrollRef = useRef<HTMLDivElement>(null)
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    overscan: 10,
  })

  const bulk = (
    <ValidationRecordsBulkButton
      records={rows.filter((row) => row.can_validate)}
    />
  )
  return (
    <div className={inline ? styles.inlineQueue : 'list-view'}>
      {inline ?
        bulk
      : <ListHeader
          label={`${title} (${rows.length})`}
          nameSingular={title}
          description={
            scope ? undefined : (
              formatMessage({
                id: 'validationQueueDescription',
                defaultMessage:
                  'Offene Validierungen im ganzen Teilprojekt. Die Liste zeigt nur Datensätze in eingeschalteten Validierungsbereichen.',
              })
            )
          }
          menus={bulk}
        />
      }
      <div className={styles.filters}>
        <Field
          className={styles.filter}
          label={formatMessage({
            id: 'validationState',
            defaultMessage: 'Validierungsstand',
          })}
        >
          <Select
            className={styles.control}
            value={filter.state}
            onChange={(e) => void setState(e.target.value)}
          >
            <option value="open">
              {formatMessage({
                id: 'validationQueueOpen',
                defaultMessage: 'Zu validieren und zurückgegeben',
              })}
            </option>
            <option value="to_validate">
              {formatMessage({
                id: 'validationToValidate',
                defaultMessage: 'Zu validieren',
              })}
            </option>
            <option value="returned">
              {formatMessage({
                id: 'validationReturned',
                defaultMessage: 'Zurückgegeben',
              })}
            </option>
          </Select>
        </Field>
        {!scope && (
          <Field
            className={styles.filter}
            label={formatMessage({
              id: 'validationQueueTable',
              defaultMessage: 'Tabelle',
            })}
          >
            <Select
              className={styles.control}
              value={filter.table}
              onChange={(e) => void setTable(e.target.value)}
            >
              <option value="">
                {formatMessage({
                  id: 'validationQueueAllTables',
                  defaultMessage: 'Alle Tabellen',
                })}
              </option>
              {Object.entries(tableLabels).map(([value, label]) => (
                <option
                  key={value}
                  value={value}
                >
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          className={styles.filter}
          label={formatMessage({
            id: 'validationQueueSearch',
            defaultMessage: 'Bezeichnung oder Ort suchen',
          })}
        >
          <Input
            className={styles.control}
            value={text}
            onChange={(_e, data) => void setText(data.value)}
          />
        </Field>
      </div>
      <div
        className={styles.list}
        ref={scrollRef}
      >
        {!result ?
          <Loading />
        : rows.length === 0 ?
          <p
            className={styles.message}
            role="status"
          >
            {formatMessage({
              id: 'validationQueueEmpty',
              defaultMessage: 'Keine offenen Validierungen für diese Auswahl.',
            })}
          </p>
        : <div
            role="list"
            aria-label={title}
            className={styles.items}
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]
              const path = [row.parent_label, row.place_label]
                .filter(Boolean)
                .join(' / ')
              const type =
                row.view_name ??
                (row.table_name === 'places' ? row.level_name : null) ??
                tableLabels[row.table_name]
              return (
                <div
                  role="listitem"
                  key={`${row.table_name}/${row.row_id}`}
                  className={styles.item}
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <Link
                    className={styles.link}
                    to={validationRecordUrl(row)}
                    search={(prev) => ({
                      ...prev,
                      validationQueue: subprojectId,
                      validationQueueScope: scope?.validationScope,
                      validationQueuePlace: scope?.placeId,
                      validationQueuePlace2: scope?.placeId2,
                      validationQueueGoal: scope?.goalId,
                    })}
                  >
                    <span className={styles.label}>
                      <ValidationMarks mark={row.validation_state} />
                      <span
                        className={styles.text}
                        title={row.label}
                      >
                        {row.label}
                      </span>
                    </span>
                    <span
                      className={`${styles.context} ${styles.text}`}
                      title={`${type} · ${path}`}
                    >
                      {type}
                      {path && ` · ${path}`}
                    </span>
                    {row.validation_comment && (
                      <span
                        className={`${styles.comment} ${styles.text}`}
                        title={row.validation_comment}
                      >
                        {row.validation_comment}
                      </span>
                    )}
                  </Link>
                </div>
              )
            })}
          </div>
        }
      </div>
    </div>
  )
}
