const replaceCurrentPage = (html: string) => {
  document.open()
  document.write(html)
  document.close()
}

const prepareWorkerHandoff = (
  serviceWorkers: ServiceWorkerContainer,
  registration: ServiceWorkerRegistration,
) => {
  let pageReplaced = false
  let controllerChanged = false

  serviceWorkers.addEventListener(
    'controllerchange',
    () => {
      if (pageReplaced) window.location.reload()
      else controllerChanged = true
    },
    { once: true },
  )

  const skipWaitingWhenInstalled = (worker: ServiceWorker | null) => {
    if (!worker) return
    const onStateChange = () => {
      if (!pageReplaced || worker.state !== 'installed') return
      worker.removeEventListener('statechange', onStateChange)
      worker.postMessage({ type: 'SKIP_WAITING' })
    }
    worker.addEventListener('statechange', onStateChange)
    onStateChange()
  }

  registration.addEventListener('updatefound', () =>
    skipWaitingWhenInstalled(registration.installing),
  )
  skipWaitingWhenInstalled(registration.installing)

  return () => {
    pageReplaced = true
    if (controllerChanged) window.location.reload()
    registration.waiting?.postMessage({ type: 'SKIP_WAITING' })
    skipWaitingWhenInstalled(registration.installing)
  }
}

// A replacement worker may take minutes to precache every file. Load the new
// HTML directly into this document instead of navigating: the old worker's
// navigation fallback would otherwise serve its cached page. Keeping the old
// worker and caches intact preserves offline use until its replacement is
// ready.
export async function prepareAppUpdate(
  replacePage: (html: string) => void = replaceCurrentPage,
) {
  const probe = await fetch(`/index.html?update=${Date.now()}`, {
    cache: 'no-store',
  })
  if (!probe.ok) throw new Error('The new version is not reachable')
  if (!probe.headers.get('content-type')?.includes('text/html')) {
    throw new Error('The new page is not an HTML document')
  }

  const html = await probe.text()
  const serviceWorkers = navigator.serviceWorker
  const registration = await serviceWorkers?.getRegistration()
  const finishHandoff =
    serviceWorkers && registration ?
      prepareWorkerHandoff(serviceWorkers, registration)
    : undefined

  replacePage(html)
  finishHandoff?.()
}
