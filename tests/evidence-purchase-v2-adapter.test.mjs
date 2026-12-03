import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {createPurchaseV2Adapter} from '../scripts/evidence-purchase-v2-adapter.mjs'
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
function fixture({edit=()=>{},editAfter=()=>{},live=()=>sha,read=()=>bytes}={}){
 let loads=0,reads=0,checks=0
 const adapter=createPurchaseV2Adapter({
  query:async(sql,args)=>{assert.equal(sql,'select evidence_internal.load_purchase_v2_snapshot($1::uuid) as snapshot');assert.deepEqual(args,[r]);const s=snapshot();edit(s);if(++loads>1)editAfter(s);return {rows:[{snapshot:s}]}},
  readPrivateDerivative:async(k,opt)=>{reads++;assert.equal(k,key);assert.deepEqual(opt,{maxBytes:8388608,expectedEtag:'synthetic-etag'});return read()},
  getLiveSourceSha:async()=>live(++checks)
 })
 return {adapter,counts:()=>({loads,reads,checks})}
}
test('exact review, private bytes and unchanged live mapping produce only a candidate',async()=>{
 const f=fixture(),v=await f.adapter.prepareReviewedCard(r)
 assert.equal(v.status,'REVIEWED_CANDIDATE_ONLY');assert.equal(v.public_release,false);assert.equal(v.media_public,false)
 assert.deepEqual(v.card.targets,['/บริการ/รับซื้อโน๊ตบุ๊ค']);assert.equal(v.card.image.width,48)
 assert.deepEqual(f.counts(),{loads:2,reads:1,checks:2})
 const output=JSON.stringify(v);for(const secret of [e,i,u,o,r,q,'PRIVATE-DEAL','PRIVATE-RECEIPT','private.jpg',key,'8000','synthetic-etag'])assert.ok(!output.includes(secret))
})
for(const [name,options] of [
 ['unrelated receipt',{edit:s=>s.stage.request_id=e}],
 ['assessment receipt',{edit:s=>s.receipt.claim_kind='ASSESSMENT_ONLY'}],
 ['cancelled receipt',{edit:s=>s.receipt.status='CANCELLED'}],
 ['unreviewed mapping',{edit:s=>s.review.target_base_sha='c'.repeat(40)}],
 ['unreviewed page',{edit:s=>s.review.target_page_path='/other'}],
 ['live source mismatch',{live:()=> 'c'.repeat(40)}],
 ['live changes after read',{live:n=>n===1?sha:'c'.repeat(40)}],
 ['revoked during read',{editAfter:s=>s.review.revoked=true}],
 ['consent changed during read',{editAfter:s=>s.evidence.permission_confirmed=false}],
 ['owner deactivated during read',{editAfter:s=>s.owner.active=false}],
 ['wrong bytes',{read:()=>new Uint8Array(64)}],
 ['upstream private error',{read:()=>{throw Error('PRIVATE-RECEIPT '+key)}}]
])test('rejects '+name,async()=>{const f=fixture(options);await assert.rejects(f.adapter.prepareReviewedCard(r),/^Error: PURCHASE_V2_ADAPTER_DENIED$/)})
test('invalid review identifier rejected without database or storage access',async()=>{const f=fixture();await assert.rejects(f.adapter.prepareReviewedCard('not-a-uuid'));assert.deepEqual(f.counts(),{loads:0,reads:0,checks:0})})
