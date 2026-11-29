import CodeMirror from '@uiw/react-codemirror'
import { sql } from '@codemirror/lang-sql'
import { EditorView } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'

import styles from './SqlEditorField.module.css'

type Props = {
  value: string
  onChange: (value: string) => void
}

// CodeMirror with its packages is 430 KB. Only SqlEditorField.tsx uses this,
// through a lazy import — see there.
export default function SqlEditor({ value, onChange }: Props) {
  return (
    <CodeMirror
      value={value}
      extensions={[sql(), EditorView.lineWrapping]}
      theme={oneDark}
      onChange={onChange}
      basicSetup={{
        lineNumbers: true,
        foldGutter: false,
        highlightActiveLine: true,
        highlightSelectionMatches: true,
        autocompletion: true,
      }}
      className={styles.codeMirror}
    />
  )
}
