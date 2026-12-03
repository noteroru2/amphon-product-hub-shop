// Draft-only server composition. No live route, DB credentials or public media.
// authenticateOwner must verify the bearer with Auth and bind the real live
// session, never manufacture JWT claims. withOwnerTransaction must use a
// restricted server principal and a real transaction: COMMIT only when its
// callback resolves; ROLLBACK on rejection, including final validation.
import {createOwnerReviewHandler} from './evidence-purchase-v2-owner-review.mjs'
import {createPurchaseV2Adapter} from './evidence-purchase-v2-adapter.mjs'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const DENY=()=>{throw Error('PURCHASE_V2_SERVICE_DENIED')}
const stageSQL='select evidence_internal.load_purchase_v2_stage($1::uuid) as stage'
const issueSQL='select evidence_internal.issue_purchase_v2_ticket($1::text,$2::uuid,$3::jsonb)'
const consumeSQL='select evidence_internal.consume_purchase_v2_ticket($1::text,$2::uuid,$3::jsonb)'
const recordSQL='select evidence_internal.record_purchase_v2_review($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::text,$9::text,$10::text,$11::boolean,$12::boolean,$13::boolean,$14::boolean) as id'
function one(result,key){if(!Array.isArray(result?.rows)||result.rows.length!==1||!result.rows[0]?.[key])DENY();return result.rows[0][key]}
export function createPurchaseV2OwnerReviewService({authenticateOwner,withOwnerTransaction,readPrivateDerivative,getLiveSourceSha,enabled=false}){
 if([authenticateOwner,withOwnerTransaction,readPrivateDerivative,getLiveSourceSha].some(x=>typeof x!=='function'))DENY()
 const tx=(ctx,fn)=>withOwnerTransaction(ctx,async db=>{if(typeof db?.query!=='function')DENY();return fn(db.query.bind(db))})
 return createOwnerReviewHandler({
  enabled,
  async withOwner(bearer,fn){
   const ctx=await authenticateOwner(bearer)
   if(!ctx||ctx.role!=='owner'||ctx.active!==true||!UUID.test(ctx.ownerId||'')||!UUID.test(ctx.sessionId||''))DENY()
   return fn(ctx)
  },
  loadStage:(ctx,id)=>tx(ctx,async query=>one(await query(stageSQL,[id]),'stage')),
  readPrivateDerivative,getLiveSourceSha,
  tickets:{issue:(ctx,hash,t)=>tx(ctx,async query=>{
   if(t.ownerId!==ctx.ownerId||t.sessionId!==ctx.sessionId)DENY()
   await query(issueSQL,[hash,t.snapshot.evidence_id,JSON.stringify(t.snapshot)])
  })},
  recordAndValidate:(ctx,s,f,flags,ticketHash)=>tx(ctx,async query=>{
   await query(consumeSQL,[ticketHash,s.evidence_id,JSON.stringify(s)])
   const id=one(await query(recordSQL,[s.stage_id,s.digest,s.target_sha,f.brand,f.province,f.method,f.title,f.specs,f.condition,f.summary,...flags]),'id')
   if(!UUID.test(id))DENY()
   // Adapter re-reads DB and actual derivative bytes before transaction commit.
   const adapter=createPurchaseV2Adapter({query,readPrivateDerivative,getLiveSourceSha})
   const v=await adapter.prepareReviewedCard(id)
   if(v.status!=='REVIEWED_CANDIDATE_ONLY'||v.media_public!==false||v.public_release!==false)DENY()
   return v
  })
 })
}
