import { Tooltip } from '@fluentui/react-components'
import {
  ArrowCircleLeft16Filled,
  CheckmarkCircle16Filled,
  Clock16Filled,
} from '@fluentui/react-icons'
import { useIntl } from 'react-intl'

import type {
  ValidationCounts,
  ValidationMark,
  ValidationState,
} from '../../modules/validationAccess.ts'
import styles from './ValidationMarks.module.css'

const icons = {
  to_validate: Clock16Filled,
  validated: CheckmarkCircle16Filled,
  returned: ArrowCircleLeft16Filled,
}

const classNames = {
  to_validate: styles.toValidate,
  validated: styles.validated,
  returned: styles.returned,
}

const useValidationStateLabels = (): Record<ValidationState, string> => {
  const { formatMessage } = useIntl()
  return {
    to_validate: formatMessage({
      id: 'validationToValidate',
      defaultMessage: 'Zu validieren',
    }),
    validated: formatMessage({
      id: 'validationValidated',
      defaultMessage: 'Validiert',
    }),
    returned: formatMessage({
      id: 'validationReturned',
      defaultMessage: 'Zurückgegeben',
    }),
  }
}

type IconProps = {
  state: ValidationState
  // the name the icon is announced with and shows on hover
  label: string
  count?: number
}

// next to text that already names the state
export const ValidationStateIcon = ({ state }: { state: ValidationState }) => {
  const Icon = icons[state]
  return (
    <span
      aria-hidden
      className={`${styles.mark} ${classNames[state]}`}
    >
      <Icon />
    </span>
  )
}

// the state named in words, the icon beside it
export const ValidationStateLabel = ({ state }: { state: ValidationState }) => {
  const labels = useValidationStateLabels()
  return (
    <span className={styles.stateLabel}>
      <ValidationStateIcon state={state} />
      {labels[state]}
    </span>
  )
}

export const ValidationIcon = ({ state, label, count }: IconProps) => {
  const Icon = icons[state]
  return (
    <Tooltip
      content={label}
      relationship="label"
      withArrow
    >
      <span
        role="img"
        className={`${styles.mark} ${classNames[state]}`}
        data-validation-state={state}
      >
        <Icon aria-hidden />
        {count !== undefined && <span className={styles.count}>{count}</span>}
      </span>
    </Tooltip>
  )
}

type Props = {
  mark?: ValidationMark
  counts?: ValidationCounts
}

/**
 * The open validation states of a row (mark) or of the rows below a folder
 * (counts), as icons. Navigation never marks validated rows: only what still
 * needs someone's attention is shown.
 */
export const ValidationMarks = ({ mark, counts }: Props) => {
  const { formatMessage } = useIntl()
  const labels = useValidationStateLabels()
  const toValidate = counts?.toValidate ?? 0
  const returned = counts?.returned ?? 0
  if (!mark && !toValidate && !returned) return null

  return (
    <span className={styles.marks}>
      {mark && (
        <ValidationIcon
          state={mark}
          label={labels[mark]}
        />
      )}
      {toValidate > 0 && (
        <ValidationIcon
          state="to_validate"
          count={toValidate}
          label={formatMessage(
            {
              id: 'validationToValidateCount',
              defaultMessage: '{count} zu validieren',
            },
            { count: toValidate },
          )}
        />
      )}
      {returned > 0 && (
        <ValidationIcon
          state="returned"
          count={returned}
          label={formatMessage(
            {
              id: 'validationReturnedCount',
              defaultMessage: '{count} zurückgegeben',
            },
            { count: returned },
          )}
        />
      )}
    </span>
  )
}
