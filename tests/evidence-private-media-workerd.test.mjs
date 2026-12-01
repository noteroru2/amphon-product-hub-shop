import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Miniflare,Response as MFResponse} from 'miniflare'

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
 const expected=[],unexpected=[]
 const env={EVIDENCE_MEDIA_ORIGIN:origin,EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',SUPABASE_URL:upstream,SUPABASE_PUBLISHABLE_KEY:'synthetic-publishable-key'}
 // Miniflare v5 removes fetchMock. All outbound requests terminate here;
 // there is deliberately no call to native fetch, even on a mismatch.
 const outboundService=async request=>{
   const next=expected.shift()
   const u=new URL(request.url)
   const body=request.method==='POST'?await request.text():undefined
   if(!next||u.origin!==upstream||u.pathname!==next.path||request.method!==next.method||request.headers.get('authorization')!=='Bearer synthetic-owner'||request.headers.get('apikey')!=='synthetic-publishable-key'||body!==next.body){
     unexpected.push({method:request.method,origin:u.origin,path:u.pathname,expected:next?.path})
     return new MFResponse('UNEXPECTED_SYNTHETIC_UPSTREAM',{status:500})
   }
   return new MFResponse(next.response,{status:next.status,headers:{'content-type':next.mime,...(next.headers||{})}})
 }
 const mf=new Miniflare({cf:false,workers:[{
   config:{name:'amphon-synthetic-media',compatibilityDate:'2026-11-01',
     manifest:{mainModule:'index.mjs',modulesRoot:dir,modules:{'index.mjs':{type:'esm',contents:entry},'shared.mjs':{type:'esm',contents:shared}}},
     env:Object.fromEntries(Object.entries(env).map(([key,value])=>[key,{type:'text',value}]))},
   dev:{rootPath:dir,outboundService:{type:'fetcher',handler:outboundService}}
 }]})
 const auth=()=>expected.push({method:'GET',path:'/auth/v1/user',status:200,response:'{"id":"synthetic-owner"}',mime:'application/json'})
 const rpc=(purpose,status=200)=>expected.push({method:'POST',path:'/rest/v1/rpc/evidence_private_access',body:JSON.stringify({p_image:image,p_purpose:purpose}),status,response:status===200?JSON.stringify({storage_path:path,version:['approved']}):'denied',mime:status===200?'application/json':'text/plain'})
 const authorize=purpose=>{auth();rpc(purpose)}
 const invoke=(purpose,token='Bearer synthetic-owner',requestOrigin=origin)=>mf.dispatchFetch(endpoint,{method:'POST',headers:{origin:requestOrigin,authorization:token,'content-type':'application/json'},body:JSON.stringify({image_id:image,purpose})})
 try {
   for(const purpose of ['PREVIEW','EXPORT']){
     authorize(purpose)
     expected.push({method:'GET',path:'/storage/v1/object/authenticated/trade-evidence-private/'+path,status:200,response:jpeg,mime:'image/jpeg'})
     authorize(purpose)
     const r=await invoke(purpose)
     const result=Buffer.from(await r.arrayBuffer())
     assert.equal(r.status,200,purpose+' stage='+r.headers.get('x-amphon-media-stage')+' body='+result.toString('utf8')+' remaining='+JSON.stringify(expected.map(x=>x.path))+' unexpected='+JSON.stringify(unexpected))
     assert.equal(r.headers.get('content-type'),'image/jpeg')
     assert.match(r.headers.get('cache-control'),/private, no-store/)
     assert.deepEqual(result,jpeg)
   }
   const missing=await invoke('PREVIEW','')
   assert.equal(missing.status,401)
   const wrongOrigin=await invoke('PREVIEW','Bearer synthetic-owner','https://wrong.invalid')
   assert.equal(wrongOrigin.status,403)
   auth();rpc('PREVIEW',403)
   const denied=await invoke('PREVIEW')
   assert.equal(denied.status,403)
   assert.equal(denied.headers.get('x-amphon-media-stage'),'RPC_HTTP')
   assert.equal(await denied.text(),'ACCESS_DENIED')
   expected.push({method:'GET',path:'/auth/v1/user',status:302,response:'redirect',mime:'text/plain',headers:{location:'https://redirect.invalid/never-follow'}})
   const redirected=await invoke('PREVIEW')
   assert.equal(redirected.status,403)
   assert.equal(await redirected.text(),'ACCESS_DENIED')
   assert.deepEqual(unexpected,[])
   assert.deepEqual(expected,[])
 } finally {
   await mf.dispose()
   rmSync(dir,{recursive:true,force:true})
 }
})
