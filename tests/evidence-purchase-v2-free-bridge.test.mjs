import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {createFreeOwnerReviewHandler,createFreeReviewWorker} from '../workers/evidence-v2-review/index.mjs'
const e='11111111-1111-4111-8111-111111111111',i='22222222-2222-4222-8222-222222222222',a='33333333-3333-4333-8333-333333333333',o='44444444-4444-4444-8444-444444444444',v='55555555-5555-4555-8555-555555555555',b='66666666-6666-4666-8666-666666666666'
const origin='https://hub.amphon.co.th',url='https://evidence-review.amphon.co.th/api/v2/owner-review',jwt='Bearer synthetic.jwt.one'
const bytes=await sharp({create:{width:48,height:32,channels:3,background:'#999999'}}).webp().toBuffer(),digest=createHash('sha256').update(bytes).digest('hex'),etag='"synthetic-etag"',sha='a'.repeat(40),key='evidence/'+e+'/'+i+'.webp'
const stage={evidence_id:e,stage_id:o,digest,etag,key,target_sha:sha,revision:['synthetic']}
const proof={stage_id:o,snapshot:stage,digest,etag,bytes:bytes.length,width:48,height:32,target_sha:sha,build_id:b,version_id:v}
const fields={brand:'lenovo',province:'อุบลราชธานี',method:'STORE',title:'Lenovo IdeaPad',specs:'RAM 8GB',condition:'',summary:'ตรวจรับสินค้าแล้ว'}
function fixture({enabled=true,denyStart=false,editAfter=false,live=v,badBytes=false}={}){
 const calls=[];let reads=0;const tickets=new Set()
 const handler=createFreeOwnerReviewHandler({enabled,
  rpc:async(auth,id,action,input)=>{
   calls.push(action);assert.equal(auth,jwt);assert.equal(id,e)
   if(action==='START'){assert.deepEqual(input,{});if(denyStart)throw Error('private detail');return structuredClone({stage,proof,attempt_id:a})}
   assert.equal(input.attempt_id,a)
   if(action==='RECHECK'){const copy=structuredClone({stage,proof,attempt_id:a});if(editAfter)copy.stage.revision=['changed'];return copy}
   if(action==='ISSUE'){assert.match(input.ticket_hash,/^[a-f0-9]{64}$/);tickets.add(input.ticket_hash);return {status:'PREVIEW_PRIVATE_ONLY'}}
   if(action==='APPROVE'){assert.deepEqual(input.fields,fields);assert.deepEqual(input.attestations,[true,true,true,true]);assert.equal(input.digest,digest);if(!tickets.delete(input.ticket_hash))throw Error('DENIED');return {status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false}}
   throw Error('DENIED')
  },readPrivate:async(k,p)=>{reads++;assert.equal(k,key);assert.equal(p.digest,digest);return badBytes?new Uint8Array(bytes.length):bytes},getLiveVersion:async()=>live
 })
 const send=(body,{from=origin,bearer=jwt,at=url,method='POST'}={})=>handler(new Request(at,{method,headers:{origin:from,authorization:bearer,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})}))
 return {send,calls,reads:()=>reads}
}
test('free Worker returns exact private WebP and opaque ticket, approves without public release',async()=>{
 const f=fixture(),r=await f.send({action:'preview',evidence_id:e})
 assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);assert.match(r.headers.get('cache-control'),/no-store/)
 assert.equal(r.headers.get('x-amphon-derivative-sha256'),digest)
 const ticket=r.headers.get('x-amphon-review-ticket');assert.match(ticket,/^[A-Za-z0-9_-]{43}$/);assert.deepEqual(f.calls,['START','RECHECK','ISSUE'])
 const req={action:'approve',evidence_id:e,ticket,digest,fields,attestations:[true,true,true,true]}
 const ok=await f.send(req);assert.deepEqual(await ok.json(),{status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false})
 assert.equal((await f.send(req)).status,403)
})
test('budget/auth denial happens before R2; changed proof, hash or live deployment never issues ticket',async()=>{
 const f=fixture({denyStart:true});assert.equal((await f.send({action:'preview',evidence_id:e})).status,403);assert.equal(f.reads(),0)
 for(const opts of [{editAfter:true},{badBytes:true},{live:b}]){const g=fixture(opts);assert.equal((await g.send({action:'preview',evidence_id:e})).status,403);assert.ok(!g.calls.includes('ISSUE'))}
})
test('disabled, wrong origin, query, bad auth, injected fields and unchecked approval deny without RPC',async()=>{
 const f=fixture({enabled:false});assert.equal((await f.send({action:'preview',evidence_id:e})).status,404)
 const g=fixture();for(const opts of [{from:'https://example.com'},{at:url+'?x=1'},{bearer:'Bearer invalid'},{method:'GET'}])assert.notEqual((await g.send({action:'preview',evidence_id:e},opts)).status,200)
 assert.equal((await g.send({action:'preview',evidence_id:e,ownerId:a})).status,403)
 assert.equal((await g.send({action:'approve',evidence_id:e,ticket:'a'.repeat(43),digest,fields,attestations:[true,true,true,false]})).status,403)
 assert.equal((await g.send({action:'approve',evidence_id:e,ticket:'a'.repeat(43),digest,fields:{...fields,summary:'0812345678'},attestations:[true,true,true,true]})).status,403)
 assert.deepEqual(g.calls,[])
})
test('worker fails closed without exact enable or capability; never needs service-role key',async()=>{
 let calls=0;const fetchImpl=async()=>{calls++;throw Error('DENIED')};const request=new Request(url,{method:'POST',headers:{origin}})
 assert.equal((await createFreeReviewWorker({},fetchImpl)(request)).status,404);assert.equal(calls,0)
 const env={EVIDENCE_V2_FREE_ENABLED:'YES_OWNER_ENABLED',SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',EVIDENCE_V2_CAPABILITY:'a'.repeat(64),CLOUDFLARE_ACCOUNT_ID:'b'.repeat(32),R2_READ_ACCESS_KEY_ID:'synthetic-read-key',R2_READ_SECRET_ACCESS_KEY:'synthetic-secret-123456789',CLOUDFLARE_READ_API_TOKEN:'synthetic-cf-read-token'}
 assert.throws(()=>createFreeReviewWorker({...env,EVIDENCE_V2_CAPABILITY:''},fetchImpl));assert.throws(()=>createFreeReviewWorker({...env,SUPABASE_SERVICE_ROLE_KEY:'secret'},fetchImpl));assert.equal(calls,0)
})

test('live transport failures expose only fixed coarse diagnostics and never upstream data',async()=>{
 const env={EVIDENCE_V2_FREE_ENABLED:'YES_OWNER_ENABLED',SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',EVIDENCE_V2_CAPABILITY:'a'.repeat(64),CLOUDFLARE_ACCOUNT_ID:'b'.repeat(32),R2_READ_ACCESS_KEY_ID:'synthetic-read-key',R2_READ_SECRET_ACCESS_KEY:'synthetic-secret-123456789',CLOUDFLARE_READ_API_TOKEN:'synthetic-cf-read-token'}
 for(const [diagnostic,upstream] of [['RPC_TRANSPORT',()=>{throw Error('private credential not for output')}],['RPC_REJECTED',()=>new Response('private upstream body',{status:403})],['RPC_INVALID_RESPONSE',()=>new Response('private invalid body',{status:200})]]){
  let calls=0
  const worker=createFreeReviewWorker(env,async(input,init)=>{calls++;assert.equal(input,'https://synthetic.supabase.co/rest/v1/rpc/evidence_v2_free_review');assert.equal(init.method,'POST');return upstream()})
  const r=await worker(new Request(url,{method:'POST',headers:{origin,authorization:jwt,'content-type':'application/json'},body:JSON.stringify({action:'preview',evidence_id:e})}))
  assert.equal(r.status,403);assert.equal(calls,1);assert.match(r.headers.get('cache-control'),/no-store/);assert.deepEqual(await r.json(),{error:'V2_REVIEW_UNAVAILABLE',diagnostic})
 }
 const f=fixture({denyStart:true});const r=await f.send({action:'preview',evidence_id:e});assert.deepEqual(await r.json(),{error:'V2_REVIEW_UNAVAILABLE',diagnostic:'RPC_REJECTED'});assert.equal(f.reads(),0)
})

test('authorized verification diagnostics distinguish drift, auth and precondition without returning upstream data',async()=>{
 for(const [opts,diagnostic] of [[{live:b},'LIVE_VERSION_MISMATCH'],[{badBytes:true},'R2_BYTES_MISMATCH'],[{editAfter:true},'SNAPSHOT_CHANGED']]){
  const f=fixture(opts),r=await f.send({action:'preview',evidence_id:e});assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'V2_REVIEW_UNAVAILABLE',diagnostic});assert.ok(!f.calls.includes('ISSUE'))
 }
 const env={EVIDENCE_V2_FREE_ENABLED:'YES_OWNER_ENABLED',SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',EVIDENCE_V2_CAPABILITY:'a'.repeat(64),CLOUDFLARE_ACCOUNT_ID:'b'.repeat(32),R2_READ_ACCESS_KEY_ID:'synthetic-read-key',R2_READ_SECRET_ACCESS_KEY:'synthetic-secret-123456789',CLOUDFLARE_READ_API_TOKEN:'synthetic-cf-read-token'}
 for(const [source,status,diagnostic] of [['live',403,'LIVE_API_AUTH'],['live',500,'LIVE_API_RESPONSE'],['r2',403,'R2_AUTH'],['r2',412,'R2_PRECONDITION'],['r2',500,'R2_RESPONSE']]){
  let reads=0
  const worker=createFreeReviewWorker(env,async(input,init)=>{
   if(input.includes('/rest/v1/rpc/')){assert.equal(JSON.parse(init.body).p_action,'START');return Response.json({stage,proof,attempt_id:a})}
   if(input.includes('api.cloudflare.com'))return source==='live'?new Response('private upstream',{status}):Response.json({success:true,result:{deployments:[{id:a,created_on:'2026-12-03T00:00:00Z',versions:[{version_id:v,percentage:100}]}]}})
   reads++;assert.equal(source,'r2');return new Response('private upstream',{status})
  })
  const r=await worker(new Request(url,{method:'POST',headers:{origin,authorization:jwt,'content-type':'application/json'},body:JSON.stringify({action:'preview',evidence_id:e})}))
  assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'V2_REVIEW_UNAVAILABLE',diagnostic});assert.equal(reads,source==='live'?0:1)
 }
})
