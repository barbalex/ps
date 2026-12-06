import Markdown from '../../components/shared/Markdown.tsx'
import { textFileLoader } from '@jdominguezg89/react-doc-viewer'
import type { DocRenderer } from '@jdominguezg89/react-doc-viewer'

import { audioMimetypes, markdownMimetypes } from './mimetypes.ts'
import styles from './index.module.css'

// text: as a string, which React always escapes. The library's own text
// renderer hands the file data to React unchecked — the advisory on its
// predecessor (GHSA-fvhg-p4hf-79x3) — so it stays off the list. The file
// goes through the library's text loader, which decodes it from the
// byte-order mark or the declared charset.
export const textRenderer: DocRenderer = ({ mainState }) => {
  const fileData = mainState.currentDocument?.fileData
  return <div className={styles.plainText}>{String(fileData ?? '')}</div>
}
textRenderer.fileTypes = ['txt', 'text/plain']
textRenderer.weight = 0
textRenderer.fileLoader = textFileLoader

// markdown via react-markdown: it renders to React elements instead of
// dangerouslySetInnerHTML, so collaborator-uploaded files cannot inject
// markup (rehype-raw deliberately stays out). remark-gfm adds tables,
// strikethrough and task lists, as in editable Markdown fields.
export const markdownRenderer: DocRenderer = ({ mainState }) => {
  const fileData = mainState.currentDocument?.fileData
  return (
    <div className={styles.markdown}>
      <Markdown source={String(fileData ?? '')} />
    </div>
  )
}
markdownRenderer.fileTypes = ['md', 'markdown', ...markdownMimetypes]
markdownRenderer.weight = 0
markdownRenderer.fileLoader = textFileLoader

// audio: the native element streams from the uri, so no file data needs
// loading — the no-op loader mirrors the library's office renderer
export const audioRenderer: DocRenderer = ({ mainState }) => {
  const uri = mainState.currentDocument?.uri
  if (!uri) return null
  return (
    <div className={styles.audio}>
      <audio
        controls
        src={uri}
      />
    </div>
  )
}
audioRenderer.fileTypes = [...audioMimetypes]
audioRenderer.weight = 0
audioRenderer.fileLoader = ({ fileLoaderComplete }) => fileLoaderComplete()
