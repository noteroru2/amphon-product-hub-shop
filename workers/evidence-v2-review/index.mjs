// DRAFT ONLY; no route, deploy or paid runtime. Uses an actual Owner JWT via
// PostgREST, a dedicated Worker-only capability, and private GET-only R2.
import {createFreeR2Reader,createFreeLiveVersionReader,verifyFreeWorkerDerivative,freeVerificationDiagnostic} from '../evidence-publisher/purchase-v2-free-verifier.mjs'
const ORIGIN='https://hub.amphon.co.th'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const HASH=/^[a-f0-9]{64}$/
const KEYS=['brand','province','method','title','specs','condition','summary']
const deny=()=>{throw Error('V2_FREE_REVIEW_DENIED')}
const headers={'cache-control':'private, no-store, max-age=0','x-content-type-options':'nosniff','access-control-allow-origin':ORIGIN,'access-control-expose-headers':'x-amphon-derivative-sha256, x-amphon-review-ticket','vary':'Origin, Authorization'}
const response=(v,s=200)=>Response.json(v,{status:s,headers})
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,'0')).join('')
const opaque=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
async function readJSON(r,max){
 if(!r.body)deny()
 const len=r.headers.get('content-length')
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))deny()
 const reader=r.body.getReader(),parts=[];let size=0,timer
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('DENIED')),5000)})
 try{while(true){const {done,value}=await Promise.race([reader.read(),timeout]);if(done)break;size+=value.byteLength;if(size>max)deny();parts.push(value)}}finally{clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock()}
 const bytes=new Uint8Array(size);let p=0;for(const part of parts){bytes.set(part,p);p+=part.length}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
}
function validate(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!UUID.test(input.evidence_id||'')||!['preview','approve'].includes(input.action))deny()
 const keys=input.action==='preview'?['action','evidence_id']:['action','evidence_id','ticket','digest','fields','attestations']
 if(Object.keys(input).sort().join(',')!==keys.sort().join(','))deny()
 if(input.action==='preview')return
 const f=input.fields
 if(!/^[A-Za-z0-9_-]{43}$/.test(input.ticket||'')||!HASH.test(input.digest||'')||!Array.isArray(input.attestations)||input.attestations.length!==4||input.attestations.some(x=>x!==true)||!f||Object.keys(f).sort().join(',')!==KEYS.slice().sort().join(','))deny()
 if(!['acer','asus','dell','hp','lenovo','apple','other'].includes(f.brand)||!['อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา','จันทบุรี'].includes(f.province)||!['STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE'].includes(f.method)||(f.method==='STORE'&&f.province!=='อุบลราชธานี'))deny()
 for(const [k,max] of [['title',100],['specs',180],['condition',120],['summary',280]]){
  if(typeof f[k]!=='string'||f[k].trim().length>max||(k!=='condition'&&f[k].trim().length<2)||/[\x00-\x1f\x7f<>{}\[\]\\\x60]|https?:|www\.|@|(?:\+66|0[689])[\d .-]{8,13}|\d{10,}|serial|imei|เลขบัญชี|บัตรประชาชน|เลขเครื่อง|ที่อยู่ลูกค้า/iu.test(f[k]))deny()
 }
}
export function createFreeOwnerReviewHandler({enabled=false,rpc,readPrivate,getLiveVersion}){
 return async request=>{
  if(enabled!==true||request.headers.get('origin')!==ORIGIN||new URL(request.url).pathname!=='/api/v2/owner-review'||new URL(request.url).search)return new Response(null,{status:404,headers:{'cache-control':'no-store'}})
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, content-type'}})
  if(request.method!=='POST')return new Response(null,{status:405,headers})
  let diagnostic='REQUEST_REJECTED', authorizedStart=false
  try{
   const jwt=request.headers.get('authorization')||''
   if(jwt.length>12000||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt)||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))deny()
   const input=await readJSON(request,4096);validate(input)
   diagnostic='VERIFICATION_REJECTED'
   const call=async(action,value)=>{
    try{return await rpc(jwt,input.evidence_id,action,value)}
    catch(e){
     // Only fixed, coarse transport codes: never upstream error bodies, JWT, capability, keys or record data.
     diagnostic=['RPC_TRANSPORT','RPC_REJECTED','RPC_INVALID_RESPONSE'].includes(e?.message)?e.message:'RPC_REJECTED'
     throw Error('DENIED')
    }
   }
   let attempt
   const verified=await verifyFreeWorkerDerivative({readPrivate,getLiveVersion,loadTrusted:async()=>{
    const r=await call(attempt?'RECHECK':'START',attempt?{attempt_id:attempt}:{})
    if(!UUID.test(r?.attempt_id||'')||r.stage?.evidence_id!==input.evidence_id||(attempt&&r.attempt_id!==attempt))deny()
    attempt=r.attempt_id;authorizedStart=true
    return {stage:r.stage,proof:r.proof}
   }})
   if(input.action==='preview'){
    const ticket=opaque()
    const result=await call('ISSUE',{attempt_id:attempt,ticket_hash:await hash(ticket)})
    if(result?.status!=='PREVIEW_PRIVATE_ONLY')deny()
    return new Response(verified.bytes,{headers:{...headers,'content-type':'image/webp','x-amphon-derivative-sha256':verified.stage.digest,'x-amphon-review-ticket':ticket}})
   }
   if(input.digest!==verified.stage.digest)deny()
   const result=await call('APPROVE',{attempt_id:attempt,ticket_hash:await hash(input.ticket),digest:input.digest,fields:input.fields,attestations:input.attestations})
   if(result?.status!=='REVIEWED_PRIVATE_ONLY'||result.media_public!==false||result.public_release!==false||result.production_deployed!==false)deny()
   return response({status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false})
  }catch(e){return response({error:'V2_REVIEW_UNAVAILABLE',diagnostic:authorizedStart&&diagnostic==='VERIFICATION_REJECTED'?(freeVerificationDiagnostic(e)||diagnostic):diagnostic},403)}
 }
}
export function createFreeReviewWorker(env,fetchImpl=fetch){
 if(env?.EVIDENCE_V2_FREE_ENABLED!=='YES_OWNER_ENABLED')return async()=>new Response(null,{status:404})
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.SUPABASE_URL||'')||!/^sb_publishable_/.test(env.SUPABASE_PUBLISHABLE_KEY||'')||!HASH.test(env.EVIDENCE_V2_CAPABILITY||'')||env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY)deny()
 const rpc=async(jwt,id,action,input)=>{
  let r
  try{r=await fetchImpl(new URL('/rest/v1/rpc/evidence_v2_free_review',env.SUPABASE_URL).href,{method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,authorization:jwt,'content-type':'application/json'},body:JSON.stringify({p_action:action,p_evidence:id,p_capability:env.EVIDENCE_V2_CAPABILITY,p_input:input}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})}
  catch{throw Error('RPC_TRANSPORT')}
  if(!r.ok){void r.body?.cancel().catch(()=>{});throw Error('RPC_REJECTED')}
  try{return await readJSON(r,65536)}catch{throw Error('RPC_INVALID_RESPONSE')}
 }
 return createFreeOwnerReviewHandler({enabled:true,rpc,readPrivate:createFreeR2Reader({accountId:env.CLOUDFLARE_ACCOUNT_ID,accessKeyId:env.R2_READ_ACCESS_KEY_ID,secretAccessKey:env.R2_READ_SECRET_ACCESS_KEY,fetchImpl}),getLiveVersion:createFreeLiveVersionReader({accountId:env.CLOUDFLARE_ACCOUNT_ID,apiToken:env.CLOUDFLARE_READ_API_TOKEN,fetchImpl})})
}
export default {async fetch(request,env){try{return await createFreeReviewWorker(env)(request)}catch{return new Response(null,{status:503,headers:{'cache-control':'no-store'}})}}}
