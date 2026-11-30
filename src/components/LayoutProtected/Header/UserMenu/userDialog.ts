import { atom } from 'jotai'

/**
 * What was asked to open a dialog: the user menu (sign-out) or the settings
 * page (the sign-in dialogs). The request lives outside both on purpose: in
 * a narrow header the user menu sits in the hamburger menu, whose popover
 * unmounts its content when it closes — which happens on the very click that
 * opens a dialog. A dialog owned by the user menu would be removed with it;
 * UserDialogs, rendered by the header itself, owns them instead.
 */
export type UserDialogRequest =
  | { dialog: 'password' }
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

/** from /auth/two-factor/status; loaded by UserDialogs, read by the menu */
export const authStatusAtom = atom<AuthStatus | undefined>(undefined)
