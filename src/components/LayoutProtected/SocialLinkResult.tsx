import { useEffect } from 'react'
import { useIntl } from 'react-intl'
import { useSetAtom } from 'jotai'

import { addNotificationAtom } from '../../store.ts'
import {
  isOtherAccountsProvider,
  PROVIDER_LABEL,
  readLinkResult,
} from '../../modules/signInMethods.ts'

/**
 * Linking a Google or Microsoft account ends with a round trip through the
 * provider back to the page it started from. This reads what it came back
 * with off the address, removes it, and tells the user.
 */
export const SocialLinkResult = () => {
  const intl = useIntl()
  const addNotification = useSetAtom(addNotificationAtom)

  useEffect(() => {
    const result = readLinkResult(window.location.href)
    const provider = result?.provider
    if (!result || !provider || !(provider in PROVIDER_LABEL)) return
    window.history.replaceState(window.history.state, '', result.remaining)
    const label = PROVIDER_LABEL[provider]
    if (result.failure === null) {
      addNotification({
        title: intl.formatMessage({
          id: 'signInMethodsLinkSucceededTitle',
          defaultMessage: 'Verknüpft',
        }),
        body: intl.formatMessage(
          {
            id: 'signInMethodsLinkSucceededBody',
            defaultMessage: '{provider} ist jetzt mit deinem Konto verknüpft.',
          },
          { provider: label },
        ),
        intent: 'success',
        duration: 8000,
      })
      return
    }
    addNotification({
      title: intl.formatMessage({
        id: 'signInMethodsLinkFailedTitle',
        defaultMessage: 'Verknüpfung fehlgeschlagen',
      }),
      body:
        isOtherAccountsProvider(result.failure) ?
          intl.formatMessage(
            {
              id: 'signInMethodsOtherAccount',
              defaultMessage:
                'Dieses {provider}-Konto gehört schon zu einem anderen Konto und kann nicht verknüpft werden.',
            },
            { provider: label },
          )
        : intl.formatMessage({
            id: 'signInMethodsActionFailed',
            defaultMessage: 'Das hat nicht geklappt. Bitte erneut versuchen.',
          }),
      intent: 'error',
      duration: 12000,
    })
  }, [addNotification, intl])

  return null
}
