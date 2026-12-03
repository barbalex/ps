import { BootSpinner, Initiating } from '../Initiating.tsx'
import { useMarkBootDone } from '../../modules/bootDone.ts'

// Shown while a route without its own pendingComponent is loading for
// longer than the router's default pendingMs. On /data the DB-init screen
// is expected (the static shell already shows it), so keep showing it —
// elsewhere a neutral spinner mirroring the static boot splash.
export const DefaultPending = () => {
  useMarkBootDone()
  const isDataRoute =
    typeof window !== 'undefined' &&
    window.location.pathname.startsWith('/data')
  return isDataRoute ? (
    <Initiating />
  ) : (
    <div style={{ position: 'fixed', inset: 0 }}>
      <BootSpinner />
    </div>
  )
}
