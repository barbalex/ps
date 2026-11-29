import { lazy, Suspense, useCallback } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Label, Text } = fluentUiReactComponents

import { Loading } from './Loading.tsx'
import styles from './SqlEditorField.module.css'

// CodeMirror is 430 KB, and only four forms show this field (qc, projectQc,
// export, projectExport). Imported statically, every chunk of those forms
// needed it — so opening one of them offline failed until the editor had
// been loaded once: its chunk is not precached, the service worker caches it
// on first use (precacheIgnores in vite.config.ts). Lazy, only the editor
// itself waits for the chunk; label, hint and validation message render
// right away.
const SqlEditor = lazy(() => import('./SqlEditorFieldEditor.tsx'))

type Props = {
  label?: string
  name: string
  value: string | null | undefined
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  hint?: string
  validationMessage?: string
  validationState?: 'none' | 'error' | 'warning' | 'success'
}

export const SqlEditorField = ({
  label,
  name,
  value,
  onChange,
  hint,
  validationMessage,
  validationState = 'none',
}: Props) => {
  const handleChange = useCallback(
    (val: string) => {
      onChange({
        target: { name, value: val },
      } as unknown as React.ChangeEvent<HTMLInputElement>)
    },
    [name, onChange],
  )

  return (
    <div className={styles.container}>
      {label && <Label className={styles.label}>{label}</Label>}
      {hint && (
        <Text
          size={200}
          className={styles.hint}
        >
          {hint}
        </Text>
      )}
      <div
        className={`${styles.editorWrapper}${
          validationState === 'error' ? ` ${styles.editorWrapperError}`
          : validationState === 'warning' ? ` ${styles.editorWrapperWarning}`
          : ''
        }`}
      >
        <Suspense
          fallback={
            <div className={styles.editorLoading}>
              <Loading
                alignLeft
                size="small"
              />
            </div>
          }
        >
          <SqlEditor
            value={value ?? ''}
            onChange={handleChange}
          />
        </Suspense>
      </div>
      {validationMessage && validationState !== 'none' && (
        <Text
          size={200}
          className={
            validationState === 'error' ?
              styles.validationError
            : styles.validationWarning
          }
        >
          {validationMessage}
        </Text>
      )}
    </div>
  )
}
