import { atom } from 'jotai'

/**
 * What was asked to open one of the signed-in user's dialogs: the settings
 * page asks for the sign-in ones and for sign-out, the passkey prompt for
 * the passkey dialog. The request is an atom, so that neither has to render
 * the dialog itself: UserDialogs, rendered once by the header, owns them all.
 */
export type UserDialogRequest =
  | { dialog: 'password' }
  | { dialog: 'email' }
  | { dialog: 'methods' }
  | { dialog: 'twoFactor' }
  | { dialog: 'passkey' }
  | {
      dialog: 'logout'
      step: 'pending' | 'wipe'
      pendingOperationsCount: number
    }

export const userDialogAtom = atom<UserDialogRequest | null>(null)

export type AuthStatus = {
  hasPassword: boolean
  twoFactorEnabled: boolean
}

/** from /auth/two-factor/status; loaded by UserDialogs, read by the settings page */
export const authStatusAtom = atom<AuthStatus | undefined>(undefined)
