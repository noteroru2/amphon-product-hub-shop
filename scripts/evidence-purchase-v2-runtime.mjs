// Native Node runtime composition. No route registration, public-media action,
// credentials or deployment here. Sharp must run on a native Node host.
import {createHash,createHmac} from 'node:crypto'
import {createPurchaseV2OwnerReviewService} from './evidence-purchase-v2-owner-service.mjs'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const SHA=/^[a-f0-9]{40}$/
const ACCOUNT=/^[a-f0-9]{32}$/
const KEY=/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/
const ETAG=/^"[^"\r\n]{1,128}"$/
const MAX=8388608
const deny=()=>{throw Error('PURCHASE_V2_RUNTIME_DENIED')}
const hash=v=>createHash('sha256').update(v).digest('hex')
const hmac=(k,v)=>createHmac('sha256',k).update(v).digest()
async function bounded(response,limit,timeout=15000){
 if(!response.ok||!response.body)deny()
 const length=response.headers.get('content-length')
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))deny()
 const reader=response.body.getReader();let n=0,timer;const parts=[]
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('DENIED')),timeout)})
 try{while(true){const {done,value}=await Promise.race([reader.read(),deadline]);if(done)break;n+=value.length;if(n>limit)deny();parts.push(value)}}finally{clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock()}
 if(length!==null&&!response.headers.get('content-encoding')&&Number(length)!==n)deny()
 return Buffer.concat(parts,n)
}
async function json(response,limit=1048576){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bounded(response,limit)))}
function jwtClaims(bearer,project,now){
 if(typeof bearer!=='string'||bearer.length>12000||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer))deny()
 const c=JSON.parse(Buffer.from(bearer.slice(7).split('.')[1],'base64url').toString('utf8'))
 if(!UUID.test(c?.sub||'')||!UUID.test(c?.session_id||'')||c.role!=='authenticated'||c.aud!=='authenticated'||c.iss!==project+'/auth/v1'||!Number.isSafeInteger(c.exp)||c.exp<=Math.floor(now()/1000))deny()
 // Never use these claims for authorization until Auth verifies the exact bearer.
 return {sub:c.sub,session_id:c.session_id,role:'authenticated',exp:c.exp}
}
export function createVerifiedOwnerTransport({supabaseUrl,publishableKey,pool,fetchImpl=fetch,now=Date.now}){
 const project=String(supabaseUrl||'').replace(/\/$/,'')
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project)||typeof publishableKey!=='string'||!publishableKey.startsWith('sb_publishable_')||typeof pool?.connect!=='function')deny()
 const verified=new WeakMap()
 async function transaction(ctx,fn){
  const c=verified.get(ctx)
  if(!c||c.exp<=Math.floor(now()/1000))deny()
  const db=await pool.connect();let discard=false
  try{
   await db.query('BEGIN')
   const r=await db.query("select session_user::text as login, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolreplication from pg_catalog.pg_roles r where r.rolname=session_user")
   const role=r?.rows?.[0]
   if(role?.login!=='evidence_v2_login'||['rolsuper','rolbypassrls','rolcreaterole','rolcreatedb','rolreplication'].some(k=>role[k]!==false))deny()
   await db.query('SET LOCAL ROLE evidence_v2_runtime')
   const roleCheck=await db.query('select current_user::text as role')
   if(roleCheck?.rows?.[0]?.role!=='evidence_v2_runtime')deny()
   // Clear legacy settings first. Set only claims verified by Supabase Auth;
   // transaction-local settings cannot leak to the next pooled request.
   await db.query("select set_config('request.jwt.claim','',true),set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','',true),set_config('request.jwt.claims',$1,true),set_config('statement_timeout','10000',true),set_config('lock_timeout','3000',true),set_config('idle_in_transaction_session_timeout','30000',true)",[JSON.stringify(c)])
   const a=await db.query('select evidence_internal.verify_purchase_v2_actor() as actor')
   if(a?.rows?.[0]?.actor?.owner_id!==c.sub||a?.rows?.[0]?.actor?.session_id!==c.session_id)deny()
   const out=await fn({query:(sql,args)=>db.query(sql,args)})
   if(c.exp<=Math.floor(now()/1000))deny()
   await db.query('COMMIT')
   return out
  }catch{
   try{await db.query('ROLLBACK')}catch{discard=true}
   deny()
  }finally{db.release(discard)}
 }
 return Object.freeze({
  async authenticateOwner(bearer){
   try{
    const c=jwtClaims(bearer,project,now)
    const user=await json(await fetchImpl(project+'/auth/v1/user',{headers:{apikey:publishableKey,authorization:bearer},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)}),65536)
    if(user?.id!==c.sub||user?.role!=='authenticated')deny()
    const ctx=Object.freeze({ownerId:c.sub,sessionId:c.session_id,role:'owner',active:true})
    verified.set(ctx,c)
    try{await transaction(ctx,async()=>true)}catch{verified.delete(ctx);deny()}
    return ctx
   }catch{deny()}
  },
  withOwnerTransaction:transaction
 })
}
// Dedicated bucket-scoped READ-ONLY S3 credentials. No PUT/DELETE signer.
export function createPrivateR2Reader({accountId,accessKeyId,secretAccessKey,fetchImpl=fetch,now=()=>new Date()}){
 if(!ACCOUNT.test(accountId||'')||typeof accessKeyId!=='string'||!accessKeyId||typeof secretAccessKey!=='string'||secretAccessKey.length<20)deny()
 return async(key,{maxBytes,expectedEtag})=>{
  try{
   if(!KEY.test(key||'')||maxBytes!==MAX||!ETAG.test(expectedEtag||''))deny()
   const host=accountId+'.r2.cloudflarestorage.com',path='/amphon-evidence-staged-private/'+key.split('/').map(encodeURIComponent).join('/')
   const stamp=now().toISOString().replace(/[:-]|\.\d{3}/g,''),date=stamp.slice(0,8),scope=date+'/auto/s3/aws4_request',empty=hash('')
   const headers={host,'if-match':expectedEtag,'x-amz-content-sha256':empty,'x-amz-date':stamp}
   const names=Object.keys(headers).sort(),signed=names.join(';'),canonical=names.map(k=>k+':'+headers[k]+'\n').join('')
   const req=['GET',path,'',canonical,signed,empty].join('\n')
   const signing=hmac(hmac(hmac(hmac('AWS4'+secretAccessKey,date),'auto'),'s3'),'aws4_request')
   const signature=hmac(signing,['AWS4-HMAC-SHA256',stamp,scope,hash(req)].join('\n')).toString('hex')
   const r=await fetchImpl('https://'+host+path,{method:'GET',headers:{'if-match':expectedEtag,'x-amz-content-sha256':empty,'x-amz-date':stamp,authorization:'AWS4-HMAC-SHA256 Credential='+accessKeyId+'/'+scope+', SignedHeaders='+signed+', Signature='+signature},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
   if(r.status!==200||r.headers.get('etag')!==expectedEtag||r.headers.get('content-type')!=='image/webp'||r.headers.get('content-encoding')!==null)deny()
   const bytes=await bounded(r,maxBytes)
   if(bytes.length<12)deny()
   return bytes
  }catch{deny()}
 }
}
// Source proof: exact successful provider build -> explicit Version ID in build
// logs -> latest single live version at 100%. Never infer from branch alone.
// A new release requires a new independently reviewed build ID.
export function createLiveSourceVerifier({accountId,apiToken,buildId,workerTag,expectedVersion,fetchImpl=fetch}){
 if(!ACCOUNT.test(accountId||'')||!ACCOUNT.test(workerTag||'')||!UUID.test(buildId||'')||typeof apiToken!=='string'||apiToken.length<20)deny()
 const root='https://api.cloudflare.com/client/v4/accounts/'+accountId
 const worker='amphon-co-th-production',branch='release/cloudflare-unified-astro7-20261118'
 if(expectedVersion!==undefined&&!UUID.test(expectedVersion))deny()
 let proof
 async function get(path,limit=2097152){const r=await json(await fetchImpl(root+path,{method:'GET',headers:{authorization:'Bearer '+apiToken},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)}),limit);if(r?.success!==true||!r.result)deny();return r.result}
 async function buildProof(){
  const b=await get('/builds/builds/'+buildId),m=b.build_trigger_metadata
  if(b.build_uuid!==buildId||b.status!=='stopped'||b.build_outcome!=='success'||b.trigger?.external_script_id!==workerTag||m?.repo_name!=='amphon.co.th'||m?.provider_account_name!=='noteroru2'||m?.branch!==branch||!SHA.test(m?.commit_hash||''))deny()
  let cursor;const seen=new Set(),versions=new Set()
  for(let n=0;n<20;n++){
   const page=await get('/builds/builds/'+buildId+'/logs'+(cursor?'?cursor='+encodeURIComponent(cursor):''))
   if(!Array.isArray(page.lines))deny()
   for(const row of page.lines){
    const line=row?.[1]
    if(typeof line!=='string')deny()
    const v=line.match(/(?:^|\s)(?:Current )?Version ID:\s*([a-f0-9-]{36})\s*$/i)
    if(v&&UUID.test(v[1]))versions.add(v[1].toLowerCase())
   }
   if(!page.cursor||seen.has(page.cursor)){
    if(page.truncated!==false||versions.size!==1||expectedVersion!==undefined&&!versions.has(expectedVersion.toLowerCase()))deny()
    return Object.freeze({version:[...versions][0],sha:m.commit_hash})
   }
   seen.add(page.cursor);cursor=page.cursor
  }
  deny()
 }
 return async()=>{
  try{
   if(!proof)proof=await buildProof()
   const d=await get('/workers/scripts/'+worker+'/deployments?per_page=10')
   if(!Array.isArray(d.deployments)||!d.deployments.length||d.deployments.some(x=>!Number.isFinite(Date.parse(x?.created_on))))deny()
   const latest=[...d.deployments].sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on))[0]
   if(!UUID.test(latest.id||'')||latest.versions?.length!==1||latest.versions[0].percentage!==100||latest.versions[0].version_id?.toLowerCase()!==proof.version)deny()
   return proof.sha
  }catch{deny()}
 }
}
export function createNativePurchaseV2Runtime({auth,r2,cloudflare,enabled=false}){
 const owner=createVerifiedOwnerTransport(auth)
 return createPurchaseV2OwnerReviewService({...owner,readPrivateDerivative:createPrivateR2Reader(r2),getLiveSourceSha:createLiveSourceVerifier(cloudflare),enabled:enabled===true})
}
