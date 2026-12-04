import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { FormattedMessage, useIntl } from 'react-intl'
import { useAtomValue } from 'jotai'

import { MdArrowBack, MdHome } from '../../shared/mdIcons.ts'
import { Menu } from './Menu.tsx'
import {
  docsReturnAtom,
  goBackFromDocs,
  isDocsPath,
} from '../../../modules/docsReturn.ts'
import styles from './index.module.css'

/**
 * "Zurück" in the docs: back to the page they were opened from
 * (modules/docsReturn.ts). Only where that page is known — a link or a
 * bookmark into the docs has none, and there the title leads home.
 */
const DocsBackButton = () => {
  const intl = useIntl()
  const navigate = useNavigate({ from: '/docs' })
  const docsReturn = useAtomValue(docsReturnAtom)

  if (!docsReturn) return null

  const label = intl.formatMessage({
    id: 'navigationDocsGoBack',
    defaultMessage: 'Zurück',
  })

  return (
    <button
      type="button"
      className={styles.backButton}
      onClick={() => goBackFromDocs((href) => navigate({ href }))}
      title={label}
      aria-label={label}
    >
      <MdArrowBack />
      <span className={styles.backLabel}>{label}</span>
    </button>
  )
}

export const Header = () => {
  const intl = useIntl()
  const { pathname } = useLocation()
  const isInDocs = isDocsPath(pathname)
  const homeLabel = intl.formatMessage({
    id: 'navigationHome',
    defaultMessage: 'Home',
  })

  return (
    <div className={`${styles.container} no-print`}>
      <div className={styles.left}>
        {isInDocs && <DocsBackButton />}
        <Link
          to="/"
          className={styles.homeLink}
          title={homeLabel}
          aria-label={homeLabel}
        >
          <MdHome />
        </Link>
        <h1 className={styles.title}>
          <Link
            to="/"
            className={styles.link}
          >
            <FormattedMessage defaultMessage="Arten fördern" />
          </Link>
        </h1>
      </div>
      <Menu />
    </div>
  )
}
