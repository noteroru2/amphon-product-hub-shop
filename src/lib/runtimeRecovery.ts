import { checkHubWorker } from './pwaRecovery'

function messageOf(value: unknown) {
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (typeof value === 'string') return value
  try { return JSON.stringify(value) } catch { return String(value ?? '') }
}

export function isRecoverableChunkError(value: unknown) {
  const message = messageOf(value).toLowerCase()
  return [
    'failed to fetch dynamically imported module',
    'error loading dynamically imported module',
    'importing a module script failed',
    'chunkloaderror',
    'loading chunk',
    'failed to fetch module script',
  ].some((needle) => message.includes(needle))
}

async function recoverFromChunkFailure(reason: unknown) {
  if (!isRecoverableChunkError(reason)) return
  // Refresh the worker check, never navigate automatically while a form is open.
  await checkHubWorker().catch(() => undefined)
}

export function installRuntimeRecovery() {
  window.addEventListener('unhandledrejection', (event) => {
    void recoverFromChunkFailure(event.reason)
  })
  window.addEventListener('error', (event) => {
    void recoverFromChunkFailure(event.error || event.message)
  })
}

export async function hardReloadHub() {
  // Manual crash-screen action only. Never clear CacheStorage, IndexedDB or auth storage.
  if (!window.confirm('กรุณาสำรองรูปต้นฉบับและบันทึกงานก่อนเปิดแอปใหม่ ต้องการดำเนินการหรือไม่?')) return
  await checkHubWorker(true).catch(() => undefined)
  window.location.reload()
}
