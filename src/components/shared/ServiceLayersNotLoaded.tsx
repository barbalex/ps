import type { ReactNode } from 'react'
import { useIntl } from 'react-intl'

import styles from './ServiceLayersNotLoaded.module.css'

/**
 * What a layer form shows for a service that has no layers on this device:
 * there is nothing to pick yet — and the button that fetches them.
 *
 * Capabilities are fetched when the user asks for them, never at app load
 * (it used to be a few dozen MB on the first open of a project, and a
 * service that moved or is down showed an error on every load). So a service
 * that syncs in, or one a project starts with, has no layers until someone
 * presses that button; the layers then sync to everyone.
 */
export const ServiceLayersNotLoaded = ({
  children,
  showHint = true,
}: {
  // the fetch button of the form
  children: ReactNode
  showHint?: boolean
}) => {
  const { formatMessage } = useIntl()

  return (
    <div className={styles.wrapper}>
      {showHint && (
        <p className={styles.hint}>
          {formatMessage({
            id: 'mapServiceLayersNotLoaded',
            defaultMessage:
              'Die Ebenen dieses Dienstes sind noch nicht geladen. Fähigkeiten laden, um eine Ebene zu wählen.',
          })}
        </p>
      )}
      {/* the WMS button sits inside an input elsewhere and pulls itself
          10px to the right — give that back here */}
      <div className={styles.button}>{children}</div>
    </div>
  )
}
