import {validatePublicationTargets} from '../../src/lib/evidencePublisherPolicy.ts'

// Queue metadata only. The user's JWT is the only authorization; no service key,
// private image access, GitHub token, automatic dispatch, or website release here.
const json=(value,status=200)=>new Response(JSON.stringify(value),{
 status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}
})
const uuid=/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const states=new Set(['PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED'])
function cors(response,origin) {
 const headers=new Headers(response.headers)
 headers.set('access-control-allow-origin',origin)
 headers.set('access-control-allow-methods','POST, OPTIONS')
 headers.set('access-control-allow-headers','Authorization, Content-Type')
 headers.set('vary','Origin')
 return new Response(response.body,{status:response.status,headers})
}
async function body(request) {
  // Application-level guard only: the upstream gateway MUST independently bound
  // unfinished client streams before/after handler execution.
  if(Number(request.headers.get('content-length')||0)>12000)throw Error('BODY_TOO_LARGE')
  if(!request.body)throw Error('BODY_INVALID')
  const reader=request.body.getReader(),parts=[]
  let total=0,deadlineTimer
  const timeout=new Promise((_resolve,reject)=>{
    deadlineTimer=setTimeout(()=>reject(Error('BODY_TIMEOUT')),5000)
  })
  let rejectAborted
  const aborted=new Promise((_resolve,reject)=>{rejectAborted=reject})
  const onAbort=()=>rejectAborted(Error('BODY_TIMEOUT'))
  request.signal.addEventListener('abort',onAbort,{once:true})
  try {
    if(request.signal.aborted)throw Error('BODY_TIMEOUT')
    while(true) {
      const {done,value}=await Promise.race([reader.read(),timeout,aborted])
      if(request.signal.aborted)throw Error('BODY_TIMEOUT')
      if(done)break
      total+=value.byteLength
      if(total>12000)throw Error('BODY_TOO_LARGE')
      parts.push(value)
    }
  } catch(error) {
    // Don't wait indefinitely for a hostile client to acknowledge cancellation.
    void reader.cancel().catch(()=>{})
    throw error
  } finally {
    clearTimeout(deadlineTimer)
    request.signal.removeEventListener('abort',onAbort)
    reader.releaseLock()
  }
  const bytes=new Uint8Array(total)
  let offset=0
  for(const part of parts){bytes.set(part,offset);offset+=part.length}
  let parsed
  try {parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch {throw Error('BODY_INVALID')}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('BODY_INVALID')
  return parsed
}

async function queue(env,bearer,action,input) {
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.SUPABASE_URL||'')||
    !env.SUPABASE_PUBLISHABLE_KEY||env.SUPABASE_SECRET_KEY||env.GITHUB_DISPATCH_TOKEN)
   throw Error('WORKER_NOT_CONFIGURED')
 const response=await globalThis.fetch(new URL('/rest/v1/rpc/evidence_publisher_queue',env.SUPABASE_URL).href,{
  method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,authorization:bearer,'content-type':'application/json'},
  body:JSON.stringify({p_action:action,p_input:input}),
  cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(16000)
 })
 if(!response.ok){
  if(response.body)void response.body.cancel().catch(()=>{})
  if(response.status===401)throw Error('UNAUTHORIZED')
  if(response.status===403)throw Error('FORBIDDEN')
  if(response.status===400||response.status===409||response.status===422)throw Error('QUEUE_REVIEW_REQUIRED')
  throw Error('UPSTREAM_DENIED')
 }
 const result=await response.json()
 if(action==='CANCEL'){
  if(result?.status!=='CANCELLED')throw Error('QUEUE_RECEIPT_INVALID')
  return json({status:'CANCELLED',media_public:false,private_media_cleanup:'DEFERRED_LOCKED_REVIEW'})
 }
 if(!['ASSESSMENT_ONLY','VERIFIED_TRANSACTION'].includes(result?.claim_kind)||
    !Array.isArray(result.requests)||result.requests.length!==input.targets.length)throw Error('QUEUE_RECEIPT_INVALID')
 const requests=result.requests.map((r,i)=>{
  const t=input.targets[i]
  if(!uuid.test(r?.id||'')||r.site_id!==t.site_id||r.page_path!==t.page_path||!states.has(r.status))
   throw Error('QUEUE_RECEIPT_INVALID')
  return {id:r.id,site_id:r.site_id,page_path:r.page_path,status:r.status}
 })
 if(new Set(requests.map(r=>r.id)).size!==requests.length)throw Error('QUEUE_RECEIPT_INVALID')
 return json({status:'QUEUED_PRIVATE_ONLY',claim_kind:result.claim_kind,requests,media_staged:false,
  dispatch:requests.map(r=>({request_id:r.id,dispatch:'PENDING_PROTECTED_WORKFLOW'})),
  media_public:false,site_source_modified:false,draft_pr_created:false,production_deployed:false},201)
}
export default {
 async fetch(request,env) {
  const url=new URL(request.url)
  if(url.search||(url.pathname!=='/api/stage'&&url.pathname!=='/api/cancel'))return new Response('Not found',{status:404})
  if(env.EVIDENCE_PUBLISHER_ENABLED!=='YES_OWNER_ENABLED'||env.EVIDENCE_PR_DISPATCH_ENABLED!=='false')
   return json({error:'PUBLISHER_DISABLED'},503)
  const origin=request.headers.get('origin')
  if(!origin||origin!==env.ALLOWED_ORIGINS)return json({error:'ORIGIN_FORBIDDEN'},403)
  if(request.method==='OPTIONS')return cors(new Response(null,{status:204,headers:{'cache-control':'no-store'}}),origin)
  if(request.method!=='POST')return cors(json({error:'METHOD_NOT_ALLOWED'},405),origin)
  try {
   const bearer=request.headers.get('authorization')||''
   if(!/^Bearer [^\s]+$/.test(bearer))throw Error('UNAUTHORIZED')
   const input=await body(request)
   if(url.pathname==='/api/stage'){
    if(!uuid.test(input.evidence_id||'')||!uuid.test(input.image_id||''))throw Error('INVALID_ID')
    const targets=validatePublicationTargets(input.targets)
    return cors(await queue(env,bearer,'STAGE',{evidence_id:input.evidence_id,image_id:input.image_id,targets}),origin)
   }
   if(!uuid.test(input.request_id||''))throw Error('INVALID_ID')
   return cors(await queue(env,bearer,'CANCEL',{request_id:input.request_id}),origin)
  }catch(error){
   const code=error instanceof Error?error.message:'UNKNOWN'
   const client=new Set(['INVALID_ID','BODY_TOO_LARGE','BODY_INVALID','TARGET_COUNT_INVALID','TARGET_INVALID',
    'SITE_INVALID','PAGE_PATH_INVALID','DUPLICATE_TARGET','QUEUE_REVIEW_REQUIRED'])
   const status=code==='UNAUTHORIZED'?401:code==='FORBIDDEN'?403:code==='BODY_TIMEOUT'?408:client.has(code)?422:500
   return cors(json({error:status===500?'PUBLISHER_FAILED':code},status),origin)
  }
 }
}
