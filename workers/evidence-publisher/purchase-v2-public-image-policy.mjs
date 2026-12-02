// Reference Web-standard serving policy, not a registered route or deployed Worker.
// loadActiveRelease must be a privileged, live, narrow DB adapter, NOT browser data.
// It must join the reviewed evidence/image/release/stage and re-check authorization in one transaction.
// readPrivateDerivative receives only the DB-proven stage key; never derive storage from request input.
const path=/^\/api\/evidence-image\/([a-f0-9]{32})\/([a-f0-9]{64})\.webp$/
const security={'Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}
const reject=()=>new Response(null,{status:404,headers:security})
async function hash(bytes){const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function active(a,id,digest){
 return a&&a.public_id===id&&a.sha256===digest&&a.release_state==='RELEASED'&&a.claim_kind==='VERIFIED_TRANSACTION'&&a.kind==='purchase'&&a.evidence_status==='APPROVED'&&a.transaction_verified===true&&a.payment_confirmed===true&&a.goods_received===true&&a.not_voided===true&&a.permission_confirmed===true&&a.privacy_reviewed===true&&a.image_approved===true&&a.visual_privacy_review===true&&a.owner_active===true&&a.revoked===false&&a.stage_state==='DONE'&&a.stage_sha256===digest&&a.current_revision===a.reviewed_revision&&typeof a.reviewed_revision==='string'&&a.current_consent_at===a.reviewed_consent_at&&typeof a.reviewed_consent_at==='string'&&typeof a.stage_key==='string'&&/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/.test(a.stage_key)&&Number.isSafeInteger(a.byte_length)&&a.byte_length>=12&&a.byte_length<=8*1024*1024
}
export async function serveReviewedPurchaseImage(request,{loadActiveRelease,readPrivateDerivative}){
 try{
  const u=new URL(request.url),m=path.exec(u.pathname)
  if(!m||u.search||!['GET','HEAD'].includes(request.method)||request.headers.has('range'))return reject()
  const [,id,digest]=m
  const a=await loadActiveRelease(id,digest)
  if(!active(a,id,digest))return reject()
  const bytes=await readPrivateDerivative(a.stage_key,a.byte_length)
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==a.byte_length||await hash(bytes)!==digest)return reject()
  // Fail closed on consent/revision changes occurring while the object was read.
  const latest=await loadActiveRelease(id,digest)
  if(!active(latest,id,digest)||latest.stage_key!==a.stage_key||latest.reviewed_revision!==a.reviewed_revision||latest.reviewed_consent_at!==a.reviewed_consent_at||latest.byte_length!==a.byte_length)return reject()
  return new Response(request.method==='HEAD'?null:bytes,{status:200,headers:{...security,'Content-Type':'image/webp','Content-Length':String(bytes.byteLength)}})
 }catch{return reject()}
}
