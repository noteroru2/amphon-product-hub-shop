import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {createHash} from 'node:crypto'
import {inspectReviewedDerivative} from '../scripts/evidence-purchase-v2-derivative.mjs'
import {serveReviewedPurchaseImage} from '../workers/evidence-publisher/purchase-v2-public-image-policy.mjs'
const id='a'.repeat(32)
const hash=b=>createHash('sha256').update(b).digest('hex')
const png=await sharp({create:{width:24,height:16,channels:3,background:'#8a9baf'}}).png().toBuffer()
const bytes=await sharp(png).webp().toBuffer()
const digest=hash(bytes)
const date='2026-11-28T12:00:00Z'
const stage='evidence/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp'
const url='https://amphon.co.th/api/evidence-image/'+id+'/'+digest+'.webp'
const fixture=()=>({public_id:id,sha256:digest,release_state:'RELEASED',claim_kind:'VERIFIED_TRANSACTION',kind:'purchase',evidence_status:'APPROVED',transaction_verified:true,payment_confirmed:true,goods_received:true,not_voided:true,permission_confirmed:true,privacy_reviewed:true,image_approved:true,visual_privacy_review:true,owner_active:true,revoked:false,stage_state:'DONE',stage_sha256:digest,current_revision:date,reviewed_revision:date,current_consent_at:date,reviewed_consent_at:date,stage_key:stage,byte_length:bytes.length})
test('actual synthetic WebP is decoded and metadata stripped',async()=>{
 const m=await inspectReviewedDerivative(bytes,digest);assert.equal(m.width,24);assert.equal(m.height,16);assert.equal(m.metadata_stripped,true)
 await assert.rejects(inspectReviewedDerivative(png,hash(png)));await assert.rejects(inspectReviewedDerivative(bytes,'0'.repeat(64)))
 const tagged=await sharp(png).webp().withExif({IFD0:{Artist:'SYNTHETIC TEST'}}).toBuffer()
 await assert.rejects(inspectReviewedDerivative(tagged,hash(tagged)))
})
test('GET and HEAD only exact active image; no cached or private data',async()=>{
 const adapter={loadActiveRelease:async(i,h)=>{assert.equal(i,id);assert.equal(h,digest);return fixture()},readPrivateDerivative:async(key,len)=>{assert.equal(key,stage);assert.equal(len,bytes.length);return bytes}}
 const r=await serveReviewedPurchaseImage(new Request(url),adapter)
 assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/webp');assert.match(r.headers.get('cache-control'),/no-store/);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),new Uint8Array(bytes));assert.ok(!JSON.stringify([...r.headers]).includes(stage))
 const head=await serveReviewedPurchaseImage(new Request(url,{method:'HEAD'}),adapter);assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0)
})
for(const [name,edit] of [
 ['draft',x=>x.release_state='DRAFT_PR_OPEN'],['assessment',x=>x.claim_kind='ASSESSMENT_ONLY'],['withdrawn',x=>x.permission_confirmed=false],['revoked',x=>x.revoked=true],['unapproved image',x=>x.image_approved=false],['voided',x=>x.not_voided=false],['unpaid',x=>x.payment_confirmed=false],['stale revision',x=>x.current_revision='changed'],['stale consent',x=>x.current_consent_at='changed'],['inactive owner',x=>x.owner_active=false],['wrong stage digest',x=>x.stage_sha256='b'.repeat(64)]
])test('deny '+name,async()=>{const x=fixture();edit(x);const r=await serveReviewedPurchaseImage(new Request(url),{loadActiveRelease:async()=>x,readPrivateDerivative:async()=>{throw Error('must not read')}});assert.equal(r.status,404)})
test('deny query, invalid id, range, other method, private path without DB or object access',async()=>{for(const req of [new Request(url+'?token=bad'),new Request(url,{headers:{Range:'bytes=0-10'}}),new Request(url,{method:'POST'}),new Request('https://amphon.co.th/api/evidence-image/private.webp')]){let reads=0;const r=await serveReviewedPurchaseImage(req,{loadActiveRelease:async()=>{reads++;return fixture()},readPrivateDerivative:async()=>{reads++;return bytes}});assert.equal(r.status,404);assert.equal(reads,0)}})
test('deny content tampering, revocation during read and adapter failure',async()=>{
 for(const adapter of [{loadActiveRelease:async()=>fixture(),readPrivateDerivative:async()=>new Uint8Array(bytes.length).fill(0)},{loadActiveRelease:(()=>{let calls=0;return async()=>({...fixture(),revoked:++calls>1})})(),readPrivateDerivative:async()=>bytes},{loadActiveRelease:async()=>{throw Error('private details')},readPrivateDerivative:async()=>bytes}]){const r=await serveReviewedPurchaseImage(new Request(url),adapter);assert.equal(r.status,404);assert.equal(await r.text(),'')}
})
