/** whether this browser can do WebAuthn at all */
export const passkeysSupported = () =>
  typeof window !== 'undefined' &&
  typeof window.PublicKeyCredential === 'function'
