import { useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Input, Field } = fluentUiReactComponents
type InputProps = React.ComponentProps<typeof Input>
type FieldProps = React.ComponentProps<typeof Field>

import styles from './TimeFields.module.css'
import type { FieldChangeData } from './fieldChange.ts'

type Props = {
  label?: string
  name: string
  value?: string
  autoFocus?: boolean
  ref?: InputProps['ref']
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  button?: React.ReactNode
  validationMessage?: FieldProps['validationMessage']
  validationState?: FieldProps['validationState']
}

export const TimeFields = ({
  label,
  name,
  value = '',
  autoFocus,
  ref,
  onChange,
  button,
  validationMessage,
  validationState,
}: Props) => {
  const valArray = (value ?? '').split(':')
  const [hours, setHours] = useState(valArray[0] ?? '')
  const [minutes, setMinutes] = useState(valArray[1] ?? '')

  const hoursMissing = hours === '' && minutes !== ''
  const minutesMissing = minutes === '' && hours !== ''

  const onChangeHours = (
    _ev: React.ChangeEvent<HTMLInputElement>,
    data?: FieldChangeData,
  ) => {
    const newHours = data?.value ?? ''
    setHours(newHours)
    if (minutes) {
      onChange({
        target: { name, value: `${newHours}:${minutes}` },
      } as unknown as React.ChangeEvent<HTMLInputElement>)
    }
  }

  const onChangeMinutes = (
    _ev: React.ChangeEvent<HTMLInputElement>,
    data?: FieldChangeData,
  ) => {
    const newMinutes = data?.value ?? ''
    setMinutes(newMinutes)
    if (hours) {
      onChange({
        target: { name, value: `${hours}:${newMinutes}` },
      } as unknown as React.ChangeEvent<HTMLInputElement>)
    }
  }

  return (
    <Field
      label={label ?? '(no label provided)'}
      validationMessage={validationMessage}
      validationState={validationState}
    >
      {({
        'aria-describedby': describedBy,
        'aria-invalid': invalid,
        ...groupProps
      }) => (
        <div className={styles.row}>
          <div
            className="field-group-horizontal"
            role="group"
            {...groupProps}
          >
            <Field
              label="hours"
              validationMessage={hoursMissing ? 'must be set' : undefined}
              validationState={hoursMissing ? 'warning' : 'none'}
            >
              <Input
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={hours}
                type="number"
                min={0}
                max={23}
                onChange={onChangeHours}
                appearance="underline"
                autoFocus={autoFocus}
                ref={ref}
              />
            </Field>
            <Field
              label="minutes"
              validationMessage={minutesMissing ? 'must be set' : undefined}
              validationState={minutesMissing ? 'warning' : 'none'}
            >
              <Input
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={minutes}
                type="number"
                min={0}
                max={59}
                onChange={onChangeMinutes}
                appearance="underline"
              />
            </Field>
          </div>
          {button && button}
        </div>
      )}
    </Field>
  )
}
