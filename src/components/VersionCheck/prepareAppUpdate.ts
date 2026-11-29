// A replacement worker first downloads every file of the new version before
// it activates — more than a thousand, which takes minutes on a phone and
// fails as often as not. A hard reload does not wait for that: it takes the
// new page from the network and leaves the downloading to the worker, which
// the new page registers afresh and which then installs in the background.
// That is what this does.
//
// The old worker has to go first, or it would answer the reload with the old
// page from its cache. It is only let go once the network has proven to hold
// the new page: offline, it stays and keeps the app running.
export async function prepareAppUpdate(
  workers: ServiceWorkerContainer | undefined,
) {
  const registration = await workers?.getRegistration()
  if (!registration) return

  // addressed with a query so that the old worker, which serves the bare
  // document from its cache, lets this request through to the network
  const probe = await fetch(`/index.html?update=${Date.now()}`, {
    cache: 'no-store',
  })
  if (!probe.ok) throw new Error('The new version is not reachable')
  if (!(await registration.unregister())) {
    throw new Error('The old service worker could not be unregistered')
  }
}
