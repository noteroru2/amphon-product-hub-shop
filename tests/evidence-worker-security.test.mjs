import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../workers/evidence-publisher/index.mjs'
const E='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',I='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const origin='https://hub.example.invalid',upstream='https://synthetic.supabase.co'
const env={SUPABASE_URL:upstream,SUPABASE_PUBLISHABLE_KEY:'synthetic-public',ALLOWED_ORIGINS:origin,
 EVIDENCE_PUBLISHER_ENABLED:'YES_OWNER_ENABLED',EVIDENCE_PR_DISPATCH_ENABLED:'false'}
const payload={evidence_id:E,image_id:I,targets:[{site_id:'amphon',page_path:'/synthetic'}]}
const receipt={claim_kind:'ASSESSMENT_ONLY',requests:[{id:I,site_id:'amphon',page_path:'/synthetic',status:'PENDING_SOURCE_PR',private_media_key:'never-return'}]}
async function exercise(handler,action){
 const original=globalThis.fetch,calls=[]
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input);calls.push(url.pathname)
  assert.equal(url.origin,upstream);assert.equal(url.pathname,'/rest/v1/rpc/evidence_publisher_queue')
  assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store')
  assert.equal(init.headers.apikey,'synthetic-public');assert.equal(init.headers.authorization,'Bearer synthetic-session')
  return handler(JSON.parse(init.body))
 }
 const invoke=(input=JSON.stringify(payload),path='/api/stage',overrides={},headers={})=>worker.fetch(new Request('https://worker.invalid'+path,{
  method:'POST',headers:{origin,authorization:'Bearer synthetic-session',...headers},body:input}),{...env,...overrides})
 try{await action({invoke,calls})}finally{globalThis.fetch=original}
}
test('queue forwards only validated metadata using caller JWT, returns sanitized receipts and cannot dispatch',async()=>{
 await exercise(input=>{assert.deepEqual(input,{p_action:'STAGE',p_input:payload});return Response.json(receipt)},async({invoke,calls})=>{
  const r=await invoke();assert.equal(r.status,201)
  const result=await r.json();assert.deepEqual(Object.keys(result.requests[0]).sort(),['id','page_path','site_id','status'])
  assert.equal(result.media_public,false);assert.equal(result.production_deployed,false);assert.equal(result.dispatch[0].dispatch,'PENDING_PROTECTED_WORKFLOW')
  assert.equal(calls.length,1)
 })
})
test('SQL rejection and redirect fail closed without leaking upstream details',async()=>{
 for(const status of [401,403,400,409,302,500]){
  await exercise(()=>new Response('PRIVATE_SQL_OR_TOKEN',{status,headers:{location:'https://redirect.invalid/'}}),async({invoke,calls})=>{
   const r=await invoke();assert.equal(r.status,status===401?401:status===403?403:[400,409].includes(status)?422:500)
   assert.doesNotMatch(await r.text(),/PRIVATE_SQL_OR_TOKEN/);assert.equal(calls.length,1)
  })
 }
})
test('malformed body, missing token, wrong origin, disabled/dispatch-enabled or privileged binding never reach RPC',async()=>{
 await exercise(()=>{throw Error('UNEXPECTED_NETWORK')},async({invoke,calls})=>{
  for(const [input,code] of [['x',422],[' '.repeat(12001),422],['"'+ 'ก'.repeat(5000)+'"',422]])assert.equal((await invoke(input)).status,code)
  assert.equal((await invoke(undefined,undefined,{}, {authorization:''})).status,401)
  assert.equal((await invoke(undefined,undefined,{}, {origin:'https://wrong.invalid'})).status,403)
  for(const flags of [{EVIDENCE_PUBLISHER_ENABLED:'false'},{EVIDENCE_PR_DISPATCH_ENABLED:'true'}])assert.equal((await invoke(undefined,undefined,flags)).status,503)
  assert.equal((await invoke(undefined,undefined,{SUPABASE_SECRET_KEY:'unexpected'})).status,500)
  assert.equal(calls.length,0)
 })
})
test('cancel is one authenticated RPC and metadata only',async()=>{
 await exercise(input=>{assert.deepEqual(input,{p_action:'CANCEL',p_input:{request_id:I}});return Response.json({status:'CANCELLED'})},async({invoke,calls})=>{
  const r=await invoke(JSON.stringify({request_id:I}),'/api/cancel');assert.equal(r.status,200)
  assert.equal((await r.json()).private_media_cleanup,'DEFERRED_LOCKED_REVIEW');assert.equal(calls.length,1)
 })
})
test('wrong or malformed queue receipts fail closed',async()=>{
 await exercise(()=>Response.json({...receipt,requests:[{...receipt.requests[0],page_path:'/wrong'}]}),async({invoke})=>assert.equal((await invoke()).status,500))
})
test('unfinished request is bounded and never reaches RPC',async()=>{
 await exercise(()=>{throw Error('UNEXPECTED_NETWORK')},async({calls})=>{
  let cancelled=false
  const stream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{'))},cancel(){cancelled=true}})
  const r=await worker.fetch(new Request('https://worker.invalid/api/stage',{method:'POST',headers:{origin,authorization:'Bearer synthetic-session'},body:stream,duplex:'half'}),env)
  assert.equal(r.status,408);assert.ok(cancelled);assert.equal(calls.length,0)
 })
})
