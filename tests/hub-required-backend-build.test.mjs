import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveConfig } from 'vite'

const approved = 'https://amphon-product-images.noteroru2.workers.dev'
const key = 'VITE_R2_UPLOAD_API'
const root = new URL('../', import.meta.url)
const envFile = readFileSync(new URL('.env.production', root), 'utf8')
const workflow = readFileSync(new URL('.github/workflows/hub-production-deploy.yml', root), 'utf8')

async function withEnv(value, fn) {
  const old = process.env[key]
  try {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
    return await fn()
  } finally {
    if (old === undefined) delete process.env[key]
    else process.env[key] = old
  }
}

const resolve = () => resolveConfig({ mode: 'production' }, 'build', 'production')

test('production default agrees with the approved existing release workflow', () => {
  assert.equal(envFile.split(/\r?\n/).filter(line => line.startsWith(key + '=')).length, 1)
  assert.ok(envFile.includes(key + '=' + approved))
  assert.ok(workflow.includes(key + ': ' + approved))
})

test('standard Vite production build resolves the default even without shell env', async () => {
  await withEnv(undefined, async () => {
    const config = await resolve()
    assert.equal(config.env[key], approved)
  })
})

test('valid explicit URL, including trailing slash, is permitted', async () => {
  for (const value of [approved, approved + '/']) {
    await withEnv(value, async () => assert.equal((await resolve()).env[key], value))
  }
})

test('blank or unapproved override cannot produce a build', async () => {
  for (const value of ['', ' ', 'http://amphon-product-images.noteroru2.workers.dev', 'https://example.invalid', approved + '/upload', approved + '?x=1', approved + '#x']) {
    await withEnv(value, async () => {
      await assert.rejects(resolve(), /HUB_BUILD_BLOCKED: VITE_R2_UPLOAD_API/)
    })
  }
})
