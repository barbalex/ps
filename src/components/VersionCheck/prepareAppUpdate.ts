// The worker lets this one navigation go to the network. A real navigation,
// unlike document.write(), also replaces the old JS realm and module cache.
export async function prepareAppUpdate(
  navigate: () => void = () => {
    const url = new URL(location.href)
    url.searchParams.set('__ps_update', '1')
    location.replace(url)
  },
) {
  const probe = await fetch(`/index.html?update=${Date.now()}`, {
    cache: 'no-store',
  })
  if (!probe.ok) throw new Error('The new version is not reachable')
  if (!probe.headers.get('content-type')?.includes('text/html')) {
    throw new Error('The new page is not an HTML document')
  }
  navigate()
}

// The new page is already running. Promote the offline copy only when its
// install completes; neither activation nor an install failure needs a reload.
export async function updateOfflineShell() {
  const registration = await navigator.serviceWorker?.getRegistration()
  if (!registration) return
  await registration.update()
  const worker = registration.waiting ?? registration.installing
  if (!worker) return
  const onStateChange = () => {
    if (worker.state === 'installed')
      worker.postMessage({ type: 'SKIP_WAITING' })
    if (worker.state !== 'installing') {
      worker.removeEventListener('statechange', onStateChange)
    }
  }
  worker.addEventListener('statechange', onStateChange)
  onStateChange()
}
