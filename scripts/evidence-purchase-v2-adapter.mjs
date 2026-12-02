// Server-only V2 adapter. No HTTP handler, credentials, public routes, IO writes or dispatch.
import {isDeepStrictEqual} from 'node:util'
import {buildReviewedPurchaseCard} from './evidence-purchase-v2.mjs'
import {inspectReviewedDerivative} from './evidence-purchase-v2-derivative.mjs'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const SHA=/^[a-f0-9]{40}$/
const HASH=/^[a-f0-9]{64}$/
const KEY=/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/
const fail=()=>{throw Error('PURCHASE_V2_ADAPTER_DENIED')}
const statement='select evidence_internal.load_purchase_v2_snapshot($1::uuid) as snapshot'
/** Dependencies MUST be bound by server composition, never taken from HTTP input.
 * query is a parameterized DB client in verified owner session context (not a
 * fabricated JWT). readPrivateDerivative is private R2 read only, capped at maxBytes.
 * getLiveSourceSha performs independently verified deployment-to-build lookup.
 * This prepares a candidate card only; no public release or proof of publication.
 */
export function createPurchaseV2Adapter({query,readPrivateDerivative,getLiveSourceSha}){
 if([query,readPrivateDerivative,getLiveSourceSha].some(x=>typeof x!=='function'))fail()
 async function load(id){
  const result=await query(statement,[id])
  if(!Array.isArray(result?.rows)||result.rows.length!==1)fail()
  const s=result.rows[0].snapshot
  if(!s||s.review?.id!==id||s.stage?.request_id!==s.receipt?.id||s.receipt?.claim_kind!=='VERIFIED_TRANSACTION'||!['PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED'].includes(s.receipt?.status)||!KEY.test(s.stage?.key||'')||!HASH.test(s.stage?.digest||'')||s.media?.sha256!==s.stage.digest||typeof s.media?.etag!=='string'||s.media.etag.length<1||s.media.consent_at!==s.stage.consent_at||s.stage.id!==s.review.stage_operation_id||!Array.isArray(s.targets)||s.targets.length!==1||!SHA.test(s.targets[0].expected_base_sha||'')||s.review.target_base_sha!==s.targets[0].expected_base_sha||s.review.target_page_path!==s.targets[0].page_path)fail()
  return s
 }
 return Object.freeze({async prepareReviewedCard(reviewId){
  if(typeof reviewId!=='string'||!UUID.test(reviewId))fail()
  try{
   const before=await load(reviewId)
   const live=await getLiveSourceSha()
   if(!SHA.test(live||'')||live!==before.targets[0].expected_base_sha)fail()
   const bytes=await readPrivateDerivative(before.stage.key,{maxBytes:8*1024*1024,expectedEtag:before.media.etag})
   const derivative=await inspectReviewedDerivative(bytes,before.stage.digest)
   const after=await load(reviewId)
   if(!isDeepStrictEqual(before,after)||await getLiveSourceSha()!==live)fail()
   const card=buildReviewedPurchaseCard({...after,derivative})
   return {status:'REVIEWED_CANDIDATE_ONLY',card,public_release:false,media_public:false}
  }catch{fail()} // no upstream errors, private paths, bytes or identities in diagnostics
 }})
}
