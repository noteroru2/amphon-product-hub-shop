import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const source = fs.readFileSync(new URL('../src/lib/pwaRecovery.ts', import.meta.url), 'utf8').replaceAll('import.meta.env', '({VITE_HUB_BUILD_ID: "test", DEV: false, PROD: true})')
const exports = {}
new Function('exports', ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports)
const {canApplyHubUpdate, activateWaitingHubWorker} = exports
const allowed = {tab:'home',saving:false,locked:false,photoJobs:0,online:true}
test('updates are restricted to idle online home', () => {
  assert.equal(canApplyHubUpdate(allowed), true)
  for (const blocked of [{tab:'add'},{tab:'orders'},{saving:true},{locked:true},{photoJobs:1},{online:false}]) {
    assert.equal(canApplyHubUpdate({...allowed,...blocked}), false)
  }
})
class FakeWorker extends EventTarget {
  state = 'installed'
  messages = []
  postMessage(message) { this.messages.push(message) }
  change(state) { this.state=state; this.dispatchEvent(new Event('statechange')) }
}
test('explicit activation waits until new worker has activated', async () => {
  const worker = new FakeWorker()
  const result = activateWaitingHubWorker({waiting:worker},200)
  assert.deepEqual(worker.messages,[{type:'SKIP_WAITING'}])
  worker.change('activating'); worker.change('activated')
  assert.equal(await result,true)
})
test('activation fails closed on redundant or timeout', async () => {
  const worker = new FakeWorker()
  const result = activateWaitingHubWorker({waiting:worker},200)
  worker.change('redundant')
  assert.equal(await result,false)
  assert.equal(await activateWaitingHubWorker({waiting:new FakeWorker()},5),false)
})
test('no waiting worker requires no activation message',async()=>assert.equal(await activateWaitingHubWorker({waiting:null}),true))
test('update and recovery preserve persisted drafts and do not auto-reload',()=>{
  const main = fs.readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8')
  const panel = fs.readFileSync(new URL('../src/components/PwaRecoveryPanel.tsx',import.meta.url),'utf8')
  const recovery = fs.readFileSync(new URL('../src/lib/runtimeRecovery.ts',import.meta.url),'utf8')
  assert.ok(main.includes('await draftWrites.current'))
  assert.ok(main.includes('failedDraftWrites.current'))
  assert.ok(main.includes('photoJobs.current'))
  assert.ok(panel.includes('locked = await prepare()'))
  assert.ok(panel.includes('await activateWaitingHubWorker(registration)'))
  assert.doesNotMatch([source,panel,recovery].join('\n'), /indexedDB\.deleteDatabase|localStorage\.clear|sessionStorage\.clear|caches\.delete|\.unregister\(/)
})
