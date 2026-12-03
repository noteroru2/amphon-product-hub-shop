import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {buildReviewedPurchaseCard,proposeTargets} from '../scripts/evidence-purchase-v2.mjs'
const eId='11111111-1111-4111-8111-111111111111',iId='22222222-2222-4222-8222-222222222222',oId='33333333-3333-4333-8333-333333333333'
const stageId='44444444-4444-4444-8444-444444444444'
const t='2026-11-28T12:00:00Z',now=new Date('2026-12-02T12:00:00Z')
function fixture(){
 const bytes=new Uint8Array(64).fill(7),sha=createHash('sha256').update(bytes).digest('hex')
 return {evidence:{id:eId,kind:'purchase',status:'APPROVED',permission_confirmed:true,privacy_reviewed:true,approved_at:t,transaction_verified:true,transaction_verified_at:t,transaction_verified_by:oId,updated_at:t,occurred_on:'2026-11-28',quantity:1,transaction_amount:8000,deal_code:'PRIVATE-DEAL',verification_reference:'PRIVATE-RECEIPT',category:'โน๊ตบุ๊ค',brand:'Lenovo',model:'IdeaPad'},image:{id:iId,evidence_id:eId,storage_path:eId+'/private.jpg',approved_for_public:true},owner:{id:oId,role:'owner',active:true},stage:{id:stageId,kind:'STAGE',state:'DONE',digest:sha,consent_at:t,key:'evidence/'+eId+'/'+iId+'.webp'},derivative:{bytes,format:'webp',metadata_stripped:true,width:1200,height:900},review:{stage_operation_id:stageId,reviewed_by:oId,reviewed_at:'2026-11-29T12:00:00Z',source:'OWNER_CHECKED_RECEIPT',goods_received:true,payment_confirmed:true,not_voided:true,evidence_id:eId,evidence_updated_at:t,image_id:iId,image_storage_path:eId+'/private.jpg',visual_privacy_review:true,revoked:false,public_id:'a'.repeat(32),derivative_sha256:sha,category:'notebook',brand:'lenovo',province:'อุบลราชธานี',method:'STORE',source_category:'โน๊ตบุ๊ค',source_brand:'Lenovo',source_model:'IdeaPad',title:'Lenovo IdeaPad Gaming',specs:'Core i5 / GTX 1650 / RAM 8GB',condition:'มีรอยใช้งาน',summary:'ตรวจเปิดเครื่องและอุปกรณ์ก่อนตกลงรับซื้อ'},targets:[{site_id:'amphon',page_path:'/บริการ/รับซื้อโน๊ตบุ๊ค',enabled:true,mapping_status:'VERIFIED',central_deploy_allowed:false,reviewed_at:t}]}
}
test('public projection is allowlisted and strips every private identity and amount',()=>{
 const card=buildReviewedPurchaseCard(fixture(),now),s=JSON.stringify(card)
 for(const v of [eId,iId,oId,'PRIVATE-DEAL','PRIVATE-RECEIPT','private.jpg','transaction_amount','8000','storage_path','reviewed_by'])assert.ok(!s.includes(v),v)
 assert.equal(card.month,'2026-11');assert.equal(card.quantity,1);assert.equal(card.method,'STORE')
})
for(const [name,edit] of [
 ['assessment',x=>x.evidence.transaction_verified=false],['unpaid',x=>x.review.payment_confirmed=false],['not received',x=>x.review.goods_received=false],['void',x=>x.review.not_voided=false],['unapproved',x=>x.evidence.status='DRAFT'],['withdrawal',x=>x.evidence.permission_confirmed=false],['owner disabled',x=>x.owner.active=false],['zero',x=>x.evidence.transaction_amount=0],['changed source',x=>x.evidence.updated_at='2026-11-30T12:00:00Z'],['unapproved image',x=>x.image.approved_for_public=false],['image replaced',x=>x.image.storage_path=eId+'/changed.jpg'],['visual privacy missing',x=>x.review.visual_privacy_review=false],['revoked',x=>x.review.revoked=true],['wrong digest',x=>x.derivative.bytes[0]=8],['stage not done',x=>x.stage.state='RUNNING'],['metadata retained',x=>x.derivative.metadata_stripped=false],['invalid locality',x=>x.review.province='ขอนแก่น'],['phone',x=>x.review.summary='โทร 0812345678'],['serial',x=>x.review.summary='Serial ABC123'],['external link',x=>x.review.title='https://example.com'],['unreviewed target',x=>x.targets[0].enabled=false],['unrelated page',x=>x.targets[0].page_path='/บริการ/รับซื้อกล้อง'],['unreviewed site',x=>x.targets[0].site_id='other'],['wrong source model',x=>x.evidence.model='ThinkPad']
])test('fails closed: '+name,()=>{const x=fixture();edit(x);assert.throws(()=>buildReviewedPurchaseCard(x,now),/PURCHASE_V2_/)})
test('shipping cannot establish local pickup',()=>assert.deepEqual(proposeTargets({brand:'lenovo',province:'ขอนแก่น',method:'SHIPPING'}),['/บริการ/รับซื้อโน๊ตบุ๊ค','/บริการ/รับซื้อ-notebook-lenovo']))
test('province proposal only where actual on-site, not branch claim',()=>assert.ok(proposeTargets({brand:'lenovo',province:'ขอนแก่น',method:'ON_SITE'}).includes('/รับซื้อ/รับซื้อโน๊ตบุ๊ค-ขอนแก่น')))

test('canonical encoded registry target projects to the same decoded public target',()=>{const x=fixture();x.targets[0].page_path=encodeURI(x.targets[0].page_path);assert.deepEqual(buildReviewedPurchaseCard(x,now).targets,['/บริการ/รับซื้อโน๊ตบุ๊ค'])})
for(const [name,edit] of [
 ['wrong operation identity',x=>x.stage.id='55555555-5555-4555-8555-555555555555'],
 ['missing reviewed operation identity',x=>delete x.review.stage_operation_id],
 ['encoded target alias duplicate',x=>x.targets.push({...x.targets[0],page_path:encodeURI(x.targets[0].page_path)})],
 ['double encoded target',x=>x.targets[0].page_path=encodeURI(encodeURI(x.targets[0].page_path))],
 ['future target review',x=>x.targets[0].reviewed_at='2026-12-03T12:00:00Z']
])test('fails closed: '+name,()=>{const x=fixture();edit(x);assert.throws(()=>buildReviewedPurchaseCard(x,now),/PURCHASE_V2_/)})

test('Apple MacBook uses exact brand target; customer shipping province never implies local pickup',()=>{
 const x=fixture();Object.assign(x.evidence,{brand:'Apple',model:'Macbook Neo'});Object.assign(x.review,{brand:'apple',source_brand:'Apple',source_model:'Macbook Neo',title:'MacBook Neo',province:'จันทบุรี',method:'SHIPPING'});x.targets.push({...x.targets[0],page_path:'/บริการ/รับซื้อ-macbook'})
 assert.deepEqual(proposeTargets(x.review),['/บริการ/รับซื้อโน๊ตบุ๊ค','/บริการ/รับซื้อ-macbook']);assert.equal(buildReviewedPurchaseCard(x,now).brand,'apple')
 x.review.brand='lenovo';assert.throws(()=>buildReviewedPurchaseCard(x,now),/SOURCE_BRAND_OR_MODEL_MISMATCH/)
 x.review.brand='apple';x.evidence.model='iPad';x.review.source_model='iPad';assert.throws(()=>buildReviewedPurchaseCard(x,now),/SOURCE_BRAND_OR_MODEL_MISMATCH/)
})
test('known notebook brand cannot be assigned to other or another brand',()=>{const x=fixture();x.review.brand='other';assert.throws(()=>buildReviewedPurchaseCard(x,now),/SOURCE_BRAND_OR_MODEL_MISMATCH/)})
