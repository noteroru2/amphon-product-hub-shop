import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {createPurchaseV2OwnerReviewService} from '../scripts/evidence-purchase-v2-owner-service.mjs'
const e='11111111-1111-4111-8111-111111111111',i='22222222-2222-4222-8222-222222222222',u='33333333-3333-4333-8333-333333333333',o='44444444-4444-4444-8444-444444444444',r='55555555-5555-4555-8555-555555555555',q='66666666-6666-4666-8666-666666666666'
const t='2026-11-28T12:00:00Z', sha='a'.repeat(40),path=encodeURI('/บริการ/รับซื้อโน๊ตบุ๊ค')
const bytes=await sharp({create:{width:48,height:32,channels:3,background:'#999999'}}).webp().toBuffer()
const digest=createHash('sha256').update(bytes).digest('hex'),key='evidence/'+e+'/'+i+'.webp'
function snapshot(){return {
 evidence:{id:e,kind:'purchase',status:'APPROVED',permission_confirmed:true,privacy_reviewed:true,transaction_verified:true,approved_at:t,transaction_verified_at:t,transaction_verified_by:u,updated_at:t,occurred_on:'2026-11-28',quantity:1,transaction_amount:8000,deal_code:'PRIVATE-DEAL',verification_reference:'PRIVATE-RECEIPT',category:'notebook',brand:'Lenovo',model:'IdeaPad'},
 image:{id:i,evidence_id:e,storage_path:e+'/private.jpg',approved_for_public:true},
 review:{id:r,stage_operation_id:o,reviewed_by:u,reviewed_at:'2026-11-29T12:00:00Z',source:'OWNER_CHECKED_RECEIPT',goods_received:true,payment_confirmed:true,not_voided:true,evidence_id:e,evidence_updated_at:t,image_id:i,image_storage_path:e+'/private.jpg',visual_privacy_review:true,revoked:false,public_id:'b'.repeat(32),derivative_sha256:digest,target_base_sha:sha,target_page_path:path,category:'notebook',brand:'lenovo',province:'อุบลราชธานี',method:'STORE',source_category:'notebook',source_brand:'Lenovo',source_model:'IdeaPad',title:'Lenovo IdeaPad',specs:'Core i5 / RAM 8GB',condition:'',summary:'ตรวจรับสินค้าเรียบร้อย'},
 owner:{id:u,role:'owner',active:true},
 stage:{id:o,kind:'STAGE',state:'DONE',digest,consent_at:t,key,request_id:q},
 targets:[{site_id:'amphon',page_path:path,enabled:true,mapping_status:'VERIFIED',central_deploy_allowed:false,reviewed_at:t,expected_base_sha:sha}],
 receipt:{id:q,status:'DRAFT_PR_OPEN',claim_kind:'VERIFIED_TRANSACTION'},
 media:{sha256:digest,etag:'synthetic-etag',written_at:t,consent_at:t}
}}

const sessionA='77777777-7777-4777-8777-777777777777',sessionB='88888888-8888-4888-8888-888888888888'
const origin='https://hub.amphon.co.th',url='https://evidence-review.amphon.co.th/api/v2/owner-review'
const fields={brand:'lenovo',province:'อุบลราชธานี',method:'STORE',title:'Lenovo IdeaPad',specs:'Core i5 / RAM 8GB',condition:'',summary:'ตรวจรับสินค้าเรียบร้อย'}
const stage={evidence_id:e,stage_id:o,digest,target_sha:sha,key,etag:'synthetic-etag',revision:[t]}
function fixture({enabled=true,role='owner',live=()=>sha}={}){
 let committed={tickets:new Map(),review:null},currentStage=structuredClone(stage),reads=0
 const service=createPurchaseV2OwnerReviewService({enabled,
  authenticateOwner:async bearer=>{if(!['Bearer one','Bearer two'].includes(bearer))throw Error('DENIED');return {ownerId:u,sessionId:bearer==='Bearer one'?sessionA:sessionB,role,active:true}},
  withOwnerTransaction:async(ctx,fn)=>{
   const next=structuredClone(committed)
   const result=await fn({async query(sql,args){
    assert.ok(Array.isArray(args))
    if(sql.includes('load_purchase_v2_stage(')){assert.deepEqual(args,[e]);return {rows:[{stage:structuredClone(currentStage)}]}}
    if(sql.includes('issue_purchase_v2_ticket(')){const [h,id,s]=args;assert.equal(id,e);assert.deepEqual(JSON.parse(s),currentStage);assert.match(h,/^[a-f0-9]{64}$/);next.tickets.set(h,{session:ctx.sessionId,s,used:false});return {rows:[{}]}}
    if(sql.includes('consume_purchase_v2_ticket(')){const [h,id,s]=args;const ticket=next.tickets.get(h);if(id!==e||!ticket||ticket.used||ticket.session!==ctx.sessionId||ticket.s!==s||JSON.stringify(currentStage)!==s)throw Error('DENIED');ticket.used=true;return {rows:[{}]}}
    if(sql.includes('record_purchase_v2_review(')){if(next.review)throw Error('DUPLICATE');assert.deepEqual(args.slice(0,3),[o,digest,sha]);assert.deepEqual(args.slice(10),[true,true,true,true]);next.review={...snapshot().review,title:args[6],specs:args[7],condition:args[8],summary:args[9],brand:args[3],province:args[4],method:args[5]};return {rows:[{id:r}]}}
    if(sql.includes('load_purchase_v2_snapshot(')){assert.deepEqual(args,[r]);assert.ok(next.review);return {rows:[{snapshot:{...snapshot(),review:next.review}}]}}
    throw Error('unexpected SQL')
   }})
   committed=next;return result
  },
  readPrivateDerivative:async(k,opt)=>{reads++;assert.equal(k,key);assert.deepEqual(opt,{maxBytes:8388608,expectedEtag:'synthetic-etag'});return bytes},
  getLiveSourceSha:async()=>live()
 })
 const send=(body,{bearer='Bearer one',from=origin,at=url}={})=>service(new Request(at,{method:'POST',headers:{origin:from,authorization:bearer,'content-type':'application/json'},body:JSON.stringify(body)}))
 return {send,state:()=>committed,reads:()=>reads,drift:()=>{currentStage.revision=['changed']}}
}
async function preview(f){const res=await f.send({action:'preview',evidence_id:e});assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/webp');assert.equal(res.headers.get('x-amphon-derivative-sha256'),digest);assert.match(res.headers.get('cache-control'),/no-store/);assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);const ticket=res.headers.get('x-amphon-review-ticket');assert.match(ticket,/^[A-Za-z0-9_-]{43}$/);assert.ok(!f.state().tickets.has(ticket));return {action:'approve',evidence_id:e,ticket,digest,fields:{...fields},attestations:[true,true,true,true]}}
test('private preview plus exact owner approval commits once and returns no private identifiers',async()=>{const f=fixture(),body=await preview(f),res=await f.send(body);assert.equal(res.status,200);assert.deepEqual(await res.json(),{status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false});assert.ok(f.state().review);assert.ok([...f.state().tickets.values()][0].used);assert.equal((await f.send(body)).status,403)})
test('disabled or wrong origin returns no image and performs no storage read',async()=>{const f=fixture({enabled:false});assert.equal((await f.send({action:'preview',evidence_id:e})).status,404);assert.equal(f.reads(),0);const g=fixture();assert.equal((await g.send({action:'preview',evidence_id:e},{from:'https://example.com'})).status,404);assert.equal(g.reads(),0)})
test('non-owner, invalid bearer and extra client claims rejected',async()=>{const f=fixture({role:'admin'});assert.equal((await f.send({action:'preview',evidence_id:e})).status,403);assert.equal(f.reads(),0);const g=fixture();assert.equal((await g.send({action:'preview',evidence_id:e},{bearer:'Bearer invalid'})).status,403);assert.equal((await g.send({action:'preview',evidence_id:e,ownerId:u})).status,403);assert.equal(g.reads(),0)})
test('same owner different session cannot approve',async()=>{const f=fixture(),body=await preview(f);assert.equal((await f.send(body,{bearer:'Bearer two'})).status,403);assert.equal(f.state().review,null);assert.equal([...f.state().tickets.values()][0].used,false)})
test('stale source revision or altered digest fails before commit',async()=>{const f=fixture(),body=await preview(f);assert.equal((await f.send({...body,digest:'f'.repeat(64)})).status,403);f.drift();assert.equal((await f.send(body)).status,403);assert.equal(f.state().review,null)})
test('unchecked attestation cannot be accepted',async()=>{const f=fixture(),body=await preview(f);body.attestations[3]=false;assert.equal((await f.send(body)).status,403);assert.equal(f.state().review,null)})
test('unsafe text rejected by real adapter rolls back both review and ticket consumption',async()=>{const f=fixture(),body=await preview(f);body.fields.summary='โทร 0812345678';assert.equal((await f.send(body)).status,403);assert.equal(f.state().review,null);assert.equal([...f.state().tickets.values()][0].used,false)})
test('production SHA changes after preview deny approval',async()=>{let live=sha;const f=fixture({live:()=>live}),body=await preview(f);live='c'.repeat(40);assert.equal((await f.send(body)).status,403);assert.equal(f.state().review,null)})
