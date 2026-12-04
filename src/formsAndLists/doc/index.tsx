import { useNavigate, useParams } from '@tanstack/react-router'
import { useAtom } from 'jotai'
import type { MouseEvent } from 'react'

import { docsMeta } from '../../../docs/metadata.ts'
import { NotFound } from '../../components/NotFound.tsx'
import { isDocsPath } from '../../modules/docsReturn.ts'
import { languageAtom, type Language } from '../../store.ts'

import '../../../docs/docs.css'

const htmlFiles = import.meta.glob('/docs/docs/*.html', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const getHtml = (docId: string, lang: Language): string => {
  const langFile = htmlFiles[`/docs/docs/${docId}_${lang}.html`]
  if (langFile !== undefined) return langFile
  // fallback to German
  return htmlFiles[`/docs/docs/${docId}_de.html`] ?? ''
}

/**
 * A link to another document opens it in this tab, as the list does: the
 * build gives every link target="_blank", and each one would open a tab
 * more — without the way back this tab knows (modules/docsReturn.ts). A
 * click that asks for a tab of its own (middle button, ctrl, cmd, shift)
 * and every other link is the browser's.
 */
const onDocClick = (
  event: MouseEvent<HTMLDivElement>,
  navigate: (href: string) => void,
) => {
  if (event.button !== 0) return
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (!(event.target instanceof Element)) return
  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link) return
  const url = new URL(link.href)
  if (url.origin !== window.location.origin || !isDocsPath(url.pathname)) {
    return
  }
  event.preventDefault()
  navigate(url.pathname + url.search + url.hash)
}

export const Doc = () => {
  const { docId } = useParams({ strict: false })
  const [language] = useAtom(languageAtom)
  const navigate = useNavigate()

  const meta = docsMeta.find((d) => d.id === docId)

  if (!meta) {
    return <NotFound table="Doc" id={docId ?? ''} />
  }

  const html = getHtml(docId!, language)

  return (
    <div className="form-outer-container">
      <div className="doc-scroll">
        <div
          className="doc"
          onClick={(event) => onDocClick(event, (href) => navigate({ href }))}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  )
}
