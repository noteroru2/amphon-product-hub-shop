import test from 'node:test'
import assert from 'node:assert/strict'
import {privateMediaWorker} from '../workers/evidence-private-media/index.mjs'
import {loadPrivateEvidenceImage} from '../src/lib/evidencePrivateMediaClient.mjs'

const origin='https://hub.synthetic.invalid'
const endpoint='https://media.synthetic.invalid/api/private-image'
const url='https://synthetic.supabase.co'
const image='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const path=image+'/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg'
const env={SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:'synthetic-publishable-key',
 EVIDENCE_MEDIA_ORIGIN:origin,EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED'}
const validBody=JSON.stringify({image_id:image,purpose:'PREVIEW'})

function setup({denied=false,revoked=false}={}) {
 const calls=[];let approvals=0
 const remote=async(input,init={})=>{
  const u=new URL(input)
  assert.equal(u.origin,url,'never redirect credentials to an arbitrary host')
  assert.equal(init.redirect,'manual')
  assert.equal(init.cache,'no-store')
  calls.push(u.pathname)
  if(u.pathname==='/auth/v1/user')return Response.json({id:image})
  if(u.pathname==='/rest/v1/rpc/evidence_private_access'){
   approvals++
   if(denied||(revoked&&approvals===2))return new Response(null,{status:403})
   return Response.json({storage_path:path,version:[revoked&&approvals===2?'revoked':'approved']})
  }
  assert.match(u.pathname,/^\/storage\/v1\/object\/authenticated\/trade-evidence-private\//)
  return new Response(new Uint8Array(24),{status:200,headers:{'content-type':'image/jpeg'}})
 }
 const handler=privateMediaWorker(env,{fetchImpl:remote,inputTimeoutMs:20})
 const invoke=(opts={})=>handler(new Request(endpoint,{
  method:opts.method||'POST',
  headers:{origin:opts.origin??origin,authorization:opts.bearer??'Bearer synthetic-session'},
  ...(opts.method==='GET'?{}:{body:opts.body??validBody})
 }))
 return {calls,invoke,handler}
}

test('private Worker serves only reviewed bytes via live Supabase auth + Storage, no signed URLs',async()=>{
 const a=setup(),r=await a.invoke()
 assert.equal(r.status,200)
 assert.equal(r.headers.get('content-type'),'image/jpeg')
 assert.match(r.headers.get('cache-control'),/no-store/)
 assert.equal((await r.arrayBuffer()).byteLength,24)
 assert.deepEqual(a.calls.filter(x=>x==='/rest/v1/rpc/evidence_private_access').length,2)
 assert.deepEqual(a.calls.filter(x=>x.startsWith('/storage/v1/')).length,1)
 assert.ok(!JSON.stringify(a.calls).includes('signed'))
})

test('revoked consent, wrong Origin, missing token, GET, unknown path and bad configuration fail closed',async()=>{
 const a=setup({revoked:true}),r=await a.invoke()
 assert.equal(r.status,403)
 assert.equal((await r.text()),'ACCESS_DENIED')
 const wrong=setup()
 assert.equal((await wrong.invoke({origin:'https://evil.invalid'})).status,403)
 assert.equal((await wrong.invoke({bearer:'none'})).status,401)
 assert.equal((await wrong.invoke({method:'GET'})).status,404)
 assert.equal((await wrong.handler(new Request('https://media.synthetic.invalid/unknown'))).status,404)
 assert.equal(wrong.calls.length,0)
 for(const bad of [
  {...env,SUPABASE_URL:'http://synthetic.supabase.co'},
  {...env,SUPABASE_URL:'https://synthetic.supabase.co/other'},
  {...env,SUPABASE_URL:'https://evil.invalid'},
  {...env,SUPABASE_PUBLISHABLE_KEY:''},
  {...env,EVIDENCE_MEDIA_ORIGIN:'https://other.invalid/path'}
 ]){
  const h=privateMediaWorker(bad,{fetchImpl:async()=>{throw Error('UNEXPECTED_NETWORK')}})
  assert.equal((await h(new Request(endpoint))).status,503)
 }
})

test('unfinished client body times out locally without reaching Supabase auth or Storage',async()=>{
 let cancelled=false
 const body=new ReadableStream({start(c){c.enqueue(new Uint8Array([123]))},cancel(){cancelled=true}})
 const calls=[]
 const handler=privateMediaWorker(env,{inputTimeoutMs:25,fetchImpl:async()=>{calls.push('network');throw Error('UNEXPECTED')}})
 const req=new Request(endpoint,{method:'POST',duplex:'half',
  headers:{origin,authorization:'Bearer synthetic'},body})
 const response=await handler(req)
 assert.equal(response.status,422)
 assert.equal((await response.text()),'REQUEST_INVALID')
 assert.equal(cancelled,true)
 assert.deepEqual(calls,[])
})

test('Hub uses explicitly configured Cloudflare URL rather than Supabase Edge Functions URL',async()=>{
 const calls=[]
 const imageBlob=await loadPrivateEvidenceImage({baseUrl:url,proxyUrl:endpoint,
  publishableKey:'synthetic-publishable-key',accessToken:'synthetic-user-token',
  imageId:image,purpose:'PREVIEW',fetchImpl:async(input,init)=>{
   calls.push({url:String(input),method:init.method,headers:init.headers})
   return new Response(new Uint8Array(24),{headers:{'content-type':'image/jpeg'}})
  }})
 assert.equal(imageBlob.size,24)
 assert.equal(calls.length,1)
 assert.equal(calls[0].url,endpoint)
 assert.equal(calls[0].method,'POST')
 assert.equal(calls[0].headers.authorization,'Bearer synthetic-user-token')
 for(const bad of ['http://media.synthetic.invalid/api/private-image',
   'https://evil.invalid/other','https://media.synthetic.invalid/api/private-image?x=1'])
  await assert.rejects(loadPrivateEvidenceImage({baseUrl:url,proxyUrl:bad,
   publishableKey:'synthetic',accessToken:'token',imageId:image,purpose:'PREVIEW',
   fetchImpl:async()=>{throw Error('NETWORK_NOT_ALLOWED')}}),/PRIVATE_MEDIA_CONFIGURATION_REQUIRED/)
})


test('Cloudflare private media default denies without owner activation',async()=>{
  for(const flag of [undefined,'false','true','WRONG']) {
    const h=privateMediaWorker({...env,EVIDENCE_PRIVATE_MEDIA_ENABLED:flag},{fetchImpl:async()=>{throw Error('UNEXPECTED_UPSTREAM')}})
    const response=await h(new Request(endpoint,{method:'POST',headers:{origin},body:validBody}))
    assert.equal(response.status,503)
    assert.equal(await response.text(),'PRIVATE_MEDIA_DISABLED')
  }
})

test('Worker reports only fixed diagnostic stages after auth, never upstream details',async()=>{
 const h=privateMediaWorker(env,{fetchImpl:async input=>{
  if(new URL(input).pathname==='/auth/v1/user')return Response.json({id:image})
  throw Error('DO_NOT_EXPOSE_UPSTREAM_SECRET')
 }})
 const r=await h(new Request(endpoint,{method:'POST',headers:{origin,authorization:'Bearer synthetic'},body:validBody}))
 assert.equal(r.status,403)
 assert.equal(r.headers.get('x-amphon-media-stage'),'RPC_REQUEST')
 assert.equal(r.headers.get('access-control-expose-headers'),'x-amphon-media-stage')
 assert.equal(await r.text(),'ACCESS_DENIED')
 const noAuth=await h(new Request(endpoint,{method:'POST',headers:{origin},body:validBody}))
 assert.equal(noAuth.status,401)
 assert.equal(noAuth.headers.get('x-amphon-media-stage'),null)
})
test('Hub diagnostics allowlist drops untrusted upstream content',async()=>{
 for(const [stage,expected] of [['RPC_HTTP','HTTP_403_RPC_HTTP'],['SECRET_PRIVATE_VALUE','HTTP_403']]){
  await assert.rejects(loadPrivateEvidenceImage({baseUrl:url,proxyUrl:endpoint,publishableKey:'synthetic',accessToken:'synthetic',imageId:image,purpose:'PREVIEW',
   fetchImpl:async()=>new Response('PRIVATE_BODY',{status:403,headers:{'x-amphon-media-stage':stage}})}),err=>err instanceof Error && err.message==='PRIVATE_MEDIA_ACCESS_DENIED:'+expected)
 }
})

test('pre-auth transport failure discloses only a fixed stage and malformed JSON is 422',async()=>{
 const h=privateMediaWorker(env,{fetchImpl:async()=>{throw Error('PRIVATE_UPSTREAM_EXCEPTION')}})
 const invoke=(body)=>h(new Request(endpoint,{method:'POST',headers:{origin,authorization:'Bearer synthetic'},body}))
 const failed=await invoke(validBody)
 assert.equal(failed.status,403)
 assert.equal(failed.headers.get('x-amphon-media-stage'),'AUTH_REQUEST')
 assert.equal(await failed.text(),'ACCESS_DENIED')
 const malformed=await invoke('{')
 assert.equal(malformed.status,422)
 assert.equal(malformed.headers.get('x-amphon-media-stage'),'REQUEST_DECODE')
 assert.equal(await malformed.text(),'REQUEST_INVALID')
 const noToken=await h(new Request(endpoint,{method:'POST',headers:{origin},body:validBody}))
 assert.equal(noToken.status,401)
 assert.equal(noToken.headers.get('x-amphon-media-stage'),null)
})

test('manual upstream redirect is rejected before credentials can follow Location',async()=>{
 const calls=[]
 const h=privateMediaWorker(env,{fetchImpl:async(input,init)=>{
  calls.push(String(input))
  assert.equal(init.redirect,'manual')
  return new Response(null,{status:302,headers:{location:'https://redirect.invalid/steal'}})
 }})
 const r=await h(new Request(endpoint,{method:'POST',headers:{origin,authorization:'Bearer synthetic'},body:validBody}))
 assert.equal(r.status,403)
 assert.equal(await r.text(),'ACCESS_DENIED')
 assert.deepEqual(calls,[url+'/auth/v1/user'])
})
