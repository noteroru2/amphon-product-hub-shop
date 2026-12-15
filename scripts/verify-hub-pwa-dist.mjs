import assert from 'node:assert/strict'
import fs from 'node:fs'
const html=fs.readFileSync('dist/index.html','utf8')
const entry=html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
assert.ok(entry,'entry must exist')
const bundle=fs.readFileSync('dist'+entry,'utf8')
const sw=fs.readFileSync('dist/sw.js','utf8')
const release=JSON.parse(fs.readFileSync('dist/release.json','utf8'))
assert.ok(bundle.includes('https://amphon-product-images.noteroru2.workers.dev'),'approved backend missing')
assert.match(release.commit,/^[a-f0-9]{40}$/)
assert.ok(bundle.includes(release.commit),'build id missing')
assert.ok(sw.includes(entry.slice(1)),'worker precache does not reference entry')
assert.ok(sw.includes('SKIP_WAITING'),'explicit activation handler missing')
assert.ok(!sw.includes('release.json'),'release manifest must not be precached')
assert.ok(!html.includes('registerSW.js'),'automatic registration injection unexpected')
console.log('HUB_PWA_DIST_PASS')
