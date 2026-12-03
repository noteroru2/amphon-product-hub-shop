// Protected GitHub Actions only: verify one existing staged WebP and persist
// a private mechanical proof. No original download, image write, PR or deploy.
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
import {storeAdapter} from './evidence-draft-pr.mjs'
import {evidenceServiceHeaders} from '../src/lib/evidenceSupabaseServerAuth.mjs'
import {inspectReviewedDerivative} from './evidence-purchase-v2-derivative.mjs'
import {createLiveSourceVerifier} from './evidence-purchase-v2-runtime.mjs'
import {createFreeR2Reader} from '../workers/evidence-publisher/purchase-v2-free-verifier.mjs'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const MAX=1048576
const deny=()=>{throw Error('V2_FREE_PROOF_DENIED')}
function validate(s,ops,id){
 const {request:q,evidence:e,image:i,requester:u,mapping:m,project:p,site}=s
 if(q?.id!==id||q.status!=='DRAFT_PR_OPEN'||q.claim_kind!=='VERIFIED_TRANSACTION'||q.evidence_id!==e?.id||q.image_id!==i?.id||i?.evidence_id!==e.id||e.kind!=='purchase'||e.category!=='notebook'||e.status!=='APPROVED'||e.transaction_verified!==true||e.permission_confirmed!==true||e.privacy_reviewed!==true||i.approved_for_public!==true||u?.id!==q.requested_by||u.role!=='owner'||u.active!==true||q.site_id!=='amphon'||site?.id!=='amphon'||site.enabled!==true||p?.production_repo!=='noteroru2/amphon.co.th'||p.production_branch!=='release/cloudflare-unified-astro7-20261118'||p.mapping_status!=='VERIFIED'||p.central_deploy_allowed!==false||m?.enabled!==true||m.site_id!==q.site_id||m.page_path!==q.page_path||!['/บริการ/รับซื้อโน๊ตบุ๊ค',encodeURI('/บริการ/รับซื้อโน๊ตบุ๊ค')].includes(m.page_path)||!/^[a-f0-9]{40}$/.test(m.expected_base_sha||''))deny()
 const stages=ops.filter(o=>o.kind==='STAGE'&&o.state==='DONE')
 if(stages.length!==1)deny()
 const o=stages[0],head=o.checkpoints?.object
 if(!UUID.test(o.id||'')||o.request_id!==id||o.key!==q.private_media_key||o.key!=='evidence/'+e.id+'/'+i.id+'.webp'||o.consent_at!==e.approved_at||!/^[a-f0-9]{64}$/.test(o.digest||'')||head?.sha256!==o.digest||!Number.isInteger(head.bytes)||head.bytes<12||head.bytes>MAX||!/^"[^"\r\n]{1,128}"$/.test(head.etag||''))deny()
 return {o,head,sha:m.expected_base_sha}
}
export async function verifyFreeSharpProof({requestId,buildId,versionId,runId,store,readPrivate,getLiveSha,saveProof}){
 if(![requestId,buildId,versionId].every(v=>UUID.test(v||''))||!/^[1-9]\d{0,17}$/.test(String(runId)))deny()
 async function load(){return {s:await store.loadSnapshot(requestId),ops:await store.operations.forRequest(requestId)}}
 const first=await load(),{o,head,sha}=validate(first.s,first.ops,requestId)
 if(await getLiveSha()!==sha)deny()
 const bytes=await readPrivate(o.key,{bytes:head.bytes,etag:head.etag})
 if(bytes.length!==head.bytes||bytes.length>MAX)deny()
 const meta=await inspectReviewedDerivative(bytes,o.digest)
 if(!isDeepStrictEqual(first,await load())||await getLiveSha()!==sha)deny()
 const result=await saveProof({p_request:requestId,p_stage:o.id,p_digest:o.digest,p_etag:head.etag,p_bytes:bytes.length,p_width:meta.width,p_height:meta.height,p_sha:sha,p_build:buildId,p_version:versionId,p_run:String(runId)})
 if(result?.status!=='SHARP_PROOF_PRIVATE_ONLY'||result.media_public!==false||result.production_deployed!==false)deny()
 return {status:'SHARP_PROOF_PRIVATE_ONLY',media_public:false,production_deployed:false}
}
async function run(env){
 if(env.GITHUB_REPOSITORY!=='noteroru2/amphon-product-hub-shop'||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_ACTOR!=='noteroru2'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.EVIDENCE_FREE_PROOF_ENABLED!=='YES_OWNER_ENABLED')deny()
 const {REQUEST_ID:requestId,BUILD_ID:buildId,VERSION_ID:versionId,GITHUB_RUN_ID:runId,AMPHON_SEO_SUPABASE_URL:url,AMPHON_SEO_SERVICE_ROLE_KEY:secret}=env
 const store=storeAdapter(url,secret)
 const readPrivate=createFreeR2Reader({accountId:env.AMPHON_CLOUDFLARE_ACCOUNT_ID,accessKeyId:env.AMPHON_R2_ACCESS_KEY_ID,secretAccessKey:env.AMPHON_R2_SECRET_ACCESS_KEY})
 const getLiveSha=createLiveSourceVerifier({accountId:env.AMPHON_CLOUDFLARE_ACCOUNT_ID,apiToken:env.AMPHON_CLOUDFLARE_API_TOKEN,workerTag:env.WORKER_TAG,buildId,expectedVersion:versionId})
 const saveProof=async body=>{
  const res=await fetch(new URL('/rest/v1/rpc/evidence_v2_record_sharp_proof',url),{method:'POST',headers:{...evidenceServiceHeaders(secret),'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(16000)})
  if(!res.ok)deny()
  return res.json()
 }
 return verifyFreeSharpProof({requestId,buildId,versionId,runId,store,readPrivate,getLiveSha,saveProof})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run(process.env).then(v=>console.log(JSON.stringify(v))).catch(()=>{console.error('V2_FREE_PROOF_DENIED');process.exitCode=1})
