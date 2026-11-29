import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { signedPrivateR2Put } from './evidence-image-sharp.mjs'

const TARGET = 'noteroru2/amphon.co.th'
const BASE = 'release/cloudflare-production'
class ProbeError extends Error {
  constructor(code, status) {
    super(code)
    this.code = code
    this.status = Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined
  }
}
function ensure(ok, code, status) { if (!ok) throw new ProbeError(code, status) }
export function safeDiagnostic(error) {
  // Never expose arbitrary exception messages, requests, URLs, response bodies or headers.
  if (!(error instanceof ProbeError)) return { code: 'PREFLIGHT_INTERNAL_ERROR' }
  return { code: error.code, ...(error.status === undefined ? {} : { http_status: error.status }) }
}

// Read-only capability probe. No real evidence IDs, customer data or writes.
export async function preflight(env, fetchImpl = fetch, uuid = randomUUID, report = () => {}) {
  ensure(env.EVIDENCE_RELEASE_SWITCH !== 'YES_OWNER_ENABLED', 'PREFLIGHT_RELEASE_SWITCH_ON')
  ensure(typeof env.PREFLIGHT_GITHUB_TOKEN === 'string' && env.PREFLIGHT_GITHUB_TOKEN.length > 10, 'PREFLIGHT_GITHUB_TOKEN_MISSING')
  const headers = { authorization: 'Bearer ' + env.PREFLIGHT_GITHUB_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
  const get = async (path, label) => {
    let r
    try { r = await fetchImpl('https://api.github.com/repos/' + TARGET + path, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000) }) }
    catch { throw new ProbeError('PREFLIGHT_GITHUB_' + label + '_NETWORK') }
    ensure(r.ok, 'PREFLIGHT_GITHUB_' + label + '_READ_REFUSED', r.status)
    try { return await r.json() }
    catch { throw new ProbeError('PREFLIGHT_GITHUB_' + label + '_INVALID_JSON') }
  }
  const repo = await get('', 'REPO')
  ensure(repo?.full_name === TARGET && repo.archived !== true, 'PREFLIGHT_TARGET_INVALID')
  report('GITHUB_REPO_READ_PASS')
  const branch = await get('/branches/' + encodeURIComponent(BASE), 'BRANCH')
  ensure(branch?.name === BASE && /^[a-f0-9]{40}$/.test(branch.commit?.sha ?? ''), 'PREFLIGHT_BRANCH_INVALID')
  report('GITHUB_BRANCH_READ_PASS')
  ensure(Boolean(env.AMPHON_CLOUDFLARE_ACCOUNT_ID), 'PREFLIGHT_R2_ACCOUNT_ID_MISSING')
  ensure(/^[a-f0-9]{32}$/i.test(env.AMPHON_CLOUDFLARE_ACCOUNT_ID), 'PREFLIGHT_R2_ACCOUNT_ID_INVALID')
  ensure(Boolean(env.AMPHON_R2_ACCESS_KEY_ID), 'PREFLIGHT_R2_ACCESS_KEY_ID_MISSING')
  ensure(typeof env.AMPHON_R2_ACCESS_KEY_ID === 'string' && env.AMPHON_R2_ACCESS_KEY_ID.length >= 10, 'PREFLIGHT_R2_ACCESS_KEY_ID_INVALID')
  ensure(Boolean(env.AMPHON_R2_SECRET_ACCESS_KEY), 'PREFLIGHT_R2_SECRET_ACCESS_KEY_MISSING')
  ensure(typeof env.AMPHON_R2_SECRET_ACCESS_KEY === 'string' && env.AMPHON_R2_SECRET_ACCESS_KEY.length >= 20, 'PREFLIGHT_R2_SECRET_ACCESS_KEY_INVALID')
  let signed
  try {
    signed = signedPrivateR2Put({
      accountId: env.AMPHON_CLOUDFLARE_ACCOUNT_ID,
      accessKeyId: env.AMPHON_R2_ACCESS_KEY_ID,
      secretAccessKey: env.AMPHON_R2_SECRET_ACCESS_KEY,
      objectKey: 'evidence/' + uuid() + '/' + uuid() + '.webp',
      method: 'HEAD'
    })
  } catch { throw new ProbeError('PREFLIGHT_R2_SIGNING_FAILED') }
  let response
  try { response = await fetchImpl(signed.endpoint, signed.request) }
  catch { throw new ProbeError('PREFLIGHT_R2_NETWORK') }
  // A random, nonexistent key returning 404 is a limited read-path signal only.
  ensure(response.status === 404, 'PREFLIGHT_R2_HEAD_NOT_EXPECTED_404', response.status)
  report('R2_MISSING_OBJECT_HEAD_PASS')
  return { github_target_read: 'PASS', target_branch_sha: branch.commit.sha,
    r2_missing_object_head: 'PASS', write_permissions_verified: false, production_write: false }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  preflight(process.env, fetch, randomUUID, message => console.log(message)).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error('EVIDENCE_INFRA_PREFLIGHT_FAILED', JSON.stringify(safeDiagnostic(error)))
    process.exitCode = 1
  })
}
