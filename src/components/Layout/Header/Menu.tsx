import { useState } from 'react'
import { MdLogin, MdMenuBook } from '../../shared/mdIcons.ts'
import { useNavigate } from '@tanstack/react-router'
import { useIntl } from 'react-intl'

import globalStyles from '../../../styles.module.css'
import styles from './Menu.module.css'
import { LanguageChooser } from '../../shared/LanguageChooser.tsx'
import { ThemeChooser } from '../../shared/ThemeChooser.tsx'

export const Menu = () => {
  const navigate = useNavigate({ from: '/' })
  const [loading, setLoading] = useState(false)
  const intl = useIntl()

  const onClickEnter = () => {
    setLoading(true)
    navigate({ to: '/data/projects' })
  }

  // in the same tab: the public pages are light, and the docs remember
  // where they were opened from (modules/docsReturn.ts)
  const onClickDocs = () => navigate({ to: '/docs' })

  const docsLabel = intl.formatMessage({
    id: 'navigationDocs',
    defaultMessage: 'Dokumentation',
  })

  return (
    <div className={globalStyles.controls}>
      <LanguageChooser />
      <ThemeChooser />
      <button
        className={styles.button}
        onClick={onClickDocs}
        title={docsLabel}
        aria-label={docsLabel}
      >
        <MdMenuBook />
      </button>
      <button
        className={styles.button}
        onClick={onClickEnter}
        disabled={loading}
        title="Enter"
      >
        <MdLogin className={loading ? styles.spinning : undefined} />
      </button>
    </div>
  )
}
