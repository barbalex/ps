import { useState, useEffect } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Textarea, Field } = fluentUiReactComponents
type TextareaProps = React.ComponentProps<typeof Textarea>
type FieldProps = React.ComponentProps<typeof Field>

import styles from './TextArea.module.css'
import type { FieldChangeHandler } from './fieldChange.ts'

type Props = Omit<Partial<TextareaProps>, 'onChange' | 'value'> &
  Pick<FieldProps, 'label' | 'validationMessage' | 'validationState'> & {
    onChange?: FieldChangeHandler
    value?: string | number
    button?: React.ReactNode
  }

export const TextArea = ({
  label,
  validationMessage,
  validationState = 'none',
  button,
  onChange: onChangeIn,
  value,
  ...textareaProps
}: Props) => {
  const [stateValue, setStateValue] = useState(
    value || value === 0 ? value : '',
  )
  useEffect(() => {
    setStateValue(value || value === 0 ? value : '')
  }, [value])

  const onChange = (event: React.ChangeEvent<HTMLTextAreaElement>) =>
    setStateValue(event.target.value)

  // consumers pass Fluent's (ev, data) change handlers;
  // from key events only the event is available
  const onChangeEvent = onChangeIn as
    ((event: React.SyntheticEvent<HTMLTextAreaElement>) => void) | undefined

  const onKeyPress = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter') {
      onChangeEvent!(event)
    }
  }

  return (
    <Field
      label={label ?? '(no label provided)'}
      validationMessage={validationMessage}
      validationState={validationState}
      className={styles.field}
    >
      <div className={styles.row}>
        <Textarea
          {...textareaProps}
          value={stateValue as string}
          onChange={onChange}
          onKeyPress={onKeyPress}
          onBlur={onChangeEvent}
          appearance="outline"
          resize="vertical"
          className={styles.textarea}
        />
        {!!button && button}
      </div>
    </Field>
  )
}
