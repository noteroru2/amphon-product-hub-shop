import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { signedPrivateR2Put } from './evidence-image-sharp.mjs'

const TARGET = 'noteroru2/amphon.co.th'
const BASE = 'release/cloudflare-production'
function ensure(ok, code) { if (!ok) throw Error(code) }

// Read-only capability probe. No real evidence IDs, customer data or writes.
export async function preflight(env, fetchImpl = fetch, uuid = randomUUID) {
  ensure(env.EVIDENCE_RELEASE_SWITCH !== 'YES_OWNER_ENABLED', 'PREFLIGHT_RELEASE_SWITCH_ON')
  ensure(typeof env.PREFLIGHT_GITHUB_TOKEN === 'string' && env.PREFLIGHT_GITHUB_TOKEN.length > 10, 'PREFLIGHT_GITHUB_TOKEN_MISSING')
  const headers = { authorization: 'Bearer ' + env.PREFLIGHT_GITHUB_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
  const get = async (path) => {
    const r = await fetchImpl('https://api.github.com/repos/' + TARGET + path, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000) })
    ensure(r.ok, 'PREFLIGHT_GITHUB_READ_REFUSED')
    return r.json()
  }
  const repo = await get('')
  ensure(repo.full_name === TARGET && repo.archived !== true, 'PREFLIGHT_TARGET_INVALID')
  const branch = await get('/branches/' + encodeURIComponent(BASE))
  ensure(branch.name === BASE && /^[a-f0-9]{40}$/.test(branch.commit?.sha ?? ''), 'PREFLIGHT_BRANCH_INVALID')
  const signed = signedPrivateR2Put({
    accountId: env.AMPHON_CLOUDFLARE_ACCOUNT_ID,
    accessKeyId: env.AMPHON_R2_ACCESS_KEY_ID,
    secretAccessKey: env.AMPHON_R2_SECRET_ACCESS_KEY,
    objectKey: 'evidence/' + uuid() + '/' + uuid() + '.webp',
    method: 'HEAD'
  })
  const response = await fetchImpl(signed.endpoint, signed.request)
  // A random, nonexistent key must return 404 with the configured credentials.
  // This is only an authentication/read-path signal, never proof of write scope.
  ensure(response.status === 404, 'PREFLIGHT_R2_HEAD_NOT_EXPECTED_404')
  return { github_target_read: 'PASS', target_branch_sha: branch.commit.sha,
    r2_missing_object_head: 'PASS', write_permissions_verified: false, production_write: false }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  preflight(process.env).then(result => console.log(JSON.stringify(result))).catch(() => {
    // Never print raw remote errors, headers, credentials, or URLs.
    console.error('EVIDENCE_INFRA_PREFLIGHT_FAILED')
    process.exitCode = 1
  })
}
