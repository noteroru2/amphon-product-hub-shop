// PWA recovery must not delete drafts, auth storage, or image blobs.
const APPROVED_ORIGIN = 'https://hub.amphon.co.th'
const API = 'https://amphon-product-images.noteroru2.workers.dev'
const BUILD = import.meta.env.VITE_HUB_BUILD_ID || 'unknown'
const CHECK_INTERVAL_MS = 60_000
let registrationPromise: Promise<ServiceWorkerRegistration | null> | undefined
let lastCheck = 0

export function canApplyHubUpdate(state: { tab: string; saving: boolean; locked: boolean; photoJobs: number; online: boolean }) {
  return state.tab === 'home' && !state.saving && !state.locked && state.photoJobs === 0 && state.online
}

export function getHubRegistration() {
  if (!('serviceWorker' in navigator) || location.origin !== APPROVED_ORIGIN && !import.meta.env.DEV) return Promise.resolve(null)
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(() => { registrationPromise = undefined; return null })
  }
  return registrationPromise
}

export async function checkHubWorker(force = false) {
  const registration = await getHubRegistration()
  if (!registration || !navigator.onLine) return registration
  if (!force && Date.now() - lastCheck < CHECK_INTERVAL_MS) return registration
  lastCheck = Date.now()
  await registration.update()
  return registration
}

export function installHubPwaMonitor() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  const check = () => { void checkHubWorker().catch(() => undefined) }
  check()
  window.addEventListener('online', check)
  window.addEventListener('pageshow', check)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
}

async function readJson(url: string) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: controller.signal, redirect: 'error' })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return await response.json()
  } finally {
    window.clearTimeout(timer)
  }
}

export async function inspectHubPwa() {
  const result = await Promise.allSettled([
    checkHubWorker(true),
    readJson('/release.json?t=' + Date.now()),
    readJson(API + '/health'),
  ])
  const registration = result[0].status === 'fulfilled' ? result[0].value : null
  const release = result[1].status === 'fulfilled' ? result[1].value : null
  const health = result[2].status === 'fulfilled' ? result[2].value : null
  const serverBuild = typeof release?.commit === 'string' && /^[a-f0-9]{40}$/i.test(release.commit) ? release.commit : null
  return {
    build: BUILD,
    serverBuild,
    mismatch: BUILD !== 'unknown' && serverBuild !== null && serverBuild !== BUILD,
    apiReady: health?.ok === true && health?.service === 'amphon-product-api',
    workerReady: registration !== null,
    waiting: !!registration?.waiting,
    origin: location.origin,
    standalone: matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
  }
}

// Only called after an explicit user action and verified draft persistence.
// No automatic reload, including when another tab changes the active worker.
export async function activateWaitingHubWorker(
  registration: ServiceWorkerRegistration,
  timeoutMs = 12000,
): Promise<boolean> {
  const waiting = registration.waiting
  if (!waiting) return true
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout>
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      waiting.removeEventListener('statechange', changed)
      resolve(ok)
    }
    const changed = () => {
      if (waiting.state === 'activated') finish(true)
      if (waiting.state === 'redundant') finish(false)
    }
    timer = setTimeout(() => finish(false), timeoutMs)
    waiting.addEventListener('statechange', changed)
    try {
      waiting.postMessage({ type: 'SKIP_WAITING' })
      changed()
    } catch { finish(false) }
  })
}
