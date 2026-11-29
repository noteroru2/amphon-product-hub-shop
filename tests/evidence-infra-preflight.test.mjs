import test from 'node:test'
import assert from 'node:assert/strict'
import { preflight } from '../scripts/evidence-infra-preflight.mjs'
const env = { PREFLIGHT_GITHUB_TOKEN: 'synthetic-token-not-real', AMPHON_CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), AMPHON_R2_ACCESS_KEY_ID: 'synthetic-key-id', AMPHON_R2_SECRET_ACCESS_KEY: 'synthetic-secret-not-real', EVIDENCE_RELEASE_SWITCH: 'OFF' }
const sha = 'b'.repeat(40)
const uuid = () => '00000000-0000-4000-8000-000000000099'
function mock(status = 404) {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method })
    if (calls.length === 1) return { ok: true, json: async () => ({ full_name: 'noteroru2/amphon.co.th', archived: false }) }
    if (calls.length === 2) return { ok: true, json: async () => ({ name: 'release/cloudflare-production', commit: { sha } }) }
    return { status }
  }
  return { calls, fetchImpl }
}
test('read-only probe uses exactly two GitHub GETs and one private R2 HEAD', async () => {
  const { calls, fetchImpl } = mock()
  const result = await preflight(env, fetchImpl, uuid)
  assert.deepEqual(calls.map(x => x.method), ['GET','GET','HEAD'])
  assert.equal(calls[0].url, 'https://api.github.com/repos/noteroru2/amphon.co.th')
  assert.match(calls[2].url, /[.]r2[.]cloudflarestorage[.]com\/amphon-evidence-staged-private\/evidence\//)
  assert.equal(result.target_branch_sha, sha)
  assert.equal(result.production_write, false)
  assert.equal(result.write_permissions_verified, false)
})
test('activation switch on fails before requests', async () => {
  const { calls, fetchImpl } = mock()
  await assert.rejects(preflight({ ...env, EVIDENCE_RELEASE_SWITCH: 'YES_OWNER_ENABLED' }, fetchImpl, uuid), /PREFLIGHT_RELEASE_SWITCH_ON/)
  assert.equal(calls.length, 0)
})
test('R2 access denied or unexpected object fails closed', async () => {
  for (const status of [403, 200, 500]) {
    const { fetchImpl } = mock(status)
    await assert.rejects(preflight(env, fetchImpl, uuid), /PREFLIGHT_R2_HEAD_NOT_EXPECTED_404/)
  }
})
