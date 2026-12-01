import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Miniflare,createFetchMock} from 'miniflare'

const origin='https://hub.synthetic.invalid'
const upstream='https://synthetic.supabase.co'
const endpoint='https://media.synthetic.invalid/api/private-image'
const image='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const path=image+'/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg'
const jpeg=Buffer.from([255,216,255,224,0,0,255,217])
const entry=readFileSync(new URL('../workers/evidence-private-media/index.mjs',import.meta.url),'utf8').replace('../../supabase/functions/_shared/evidence-private-media.mjs','./shared.mjs')
const shared=readFileSync(new URL('../supabase/functions/_shared/evidence-private-media.mjs',import.meta.url),'utf8')

test('real workerd HTTP path: no injectable fake handler, mocked upstream only, PREVIEW/EXPORT and denied access',{timeout:60000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'amphon-media-workerd-'))
 writeFileSync(join(dir,'index.mjs'),entry)
 writeFileSync(join(dir,'shared.mjs'),shared)
 const mock=createFetchMock()
 mock.disableNetConnect()
 const pool=mock.get(upstream)
 const env={EVIDENCE_MEDIA_ORIGIN:origin,EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',SUPABASE_URL:upstream,SUPABASE_PUBLISHABLE_KEY:'synthetic-publishable-key'}
 const mf=new Miniflare({modules:true,scriptPath:join(dir,'index.mjs'),modulesRoot:dir,compatibilityDate:'2026-11-01',cf:false,bindings:env,fetchMock:mock})
 const authHeaders={authorization:'Bearer synthetic-owner',apikey:'synthetic-publishable-key'}
 const authorize=(purpose)=>{
   pool.intercept({method:'GET',path:'/auth/v1/user',headers:authHeaders}).reply(200,'{"id":"synthetic-owner"}',{headers:{'content-type':'application/json'}})
   pool.intercept({method:'POST',path:'/rest/v1/rpc/evidence_private_access',headers:authHeaders,body:JSON.stringify({p_image:image,p_purpose:purpose})}).reply(200,JSON.stringify({storage_path:path,version:['approved']}),{headers:{'content-type':'application/json'}})
 }
 const invoke=(purpose,token='Bearer synthetic-owner',requestOrigin=origin)=>mf.dispatchFetch(endpoint,{method:'POST',headers:{origin:requestOrigin,authorization:token,'content-type':'application/json'},body:JSON.stringify({image_id:image,purpose})})
 try {
   for(const purpose of ['PREVIEW','EXPORT']){
     authorize(purpose)
     pool.intercept({method:'GET',path:'/storage/v1/object/authenticated/trade-evidence-private/'+path,headers:authHeaders}).reply(200,jpeg,{headers:{'content-type':'image/jpeg'}})
     authorize(purpose)
     const r=await invoke(purpose)
     const result=Buffer.from(await r.arrayBuffer())
     assert.equal(r.status,200,purpose+' stage='+r.headers.get('x-amphon-media-stage')+' body='+result.toString('utf8'))
     assert.equal(r.headers.get('content-type'),'image/jpeg')
     assert.match(r.headers.get('cache-control'),/private, no-store/)
     assert.deepEqual(result,jpeg)
   }
   const missing=await invoke('PREVIEW','')
   assert.equal(missing.status,401)
   const wrongOrigin=await invoke('PREVIEW','Bearer synthetic-owner','https://wrong.invalid')
   assert.equal(wrongOrigin.status,403)
   const revokedBody=JSON.stringify({p_image:image,p_purpose:'PREVIEW'})
   pool.intercept({method:'GET',path:'/auth/v1/user',headers:authHeaders}).reply(200,'{"id":"synthetic-owner"}',{headers:{'content-type':'application/json'}})
   pool.intercept({method:'POST',path:'/rest/v1/rpc/evidence_private_access',headers:authHeaders,body:revokedBody}).reply(403,'denied',{headers:{'content-type':'text/plain'}})
   const denied=await invoke('PREVIEW')
   assert.equal(denied.status,403)
   assert.equal(denied.headers.get('x-amphon-media-stage'),'RPC_HTTP')
   assert.equal(await denied.text(),'ACCESS_DENIED')
   mock.assertNoPendingInterceptors()
 } finally {
   await mf.dispose()
   await mock.close()
   rmSync(dir,{recursive:true,force:true})
 }
})
