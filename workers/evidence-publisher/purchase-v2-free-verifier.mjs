// Cloudflare Worker-compatible verification only. No native Sharp import,
// paid Images/Containers/Hyperdrive, public route, or write-capable method.
// The protected workflow fully decodes the exact staged bytes; this module
// independently verifies that exact hash and current deployment before review.
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const SHA=/^[a-f0-9]{40}$/
const HASH=/^[a-f0-9]{64}$/
const ACCOUNT=/^[a-f0-9]{32}$/
const KEY=/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/
const ETAG=/^"[^"\r\n]{1,128}"$/
const MAX=1048576
const enc=new TextEncoder()
const deny=(code)=>{throw Error('V2_FREE_WORKER_DENIED'+(code?':'+code:''))}
const safeCodes=new Set(["PROOF_INVALID","LIVE_API_TRANSPORT","LIVE_API_AUTH","LIVE_API_RESPONSE","LIVE_VERSION_MISMATCH","R2_TRANSPORT","R2_AUTH","R2_PRECONDITION","R2_RESPONSE","R2_BYTES_MISMATCH","R2_SIGNING","R2_HTTP_400","R2_HTTP_404","R2_HTTP_429","R2_ETAG","R2_MIME","R2_ENCODING","R2_BODY","R2_CREDENTIAL_FORMAT","R2_S3_INVALID_ACCESS_KEY","R2_S3_INVALID_AUTH_HEADER","R2_S3_SIGNATURE_MISMATCH","R2_S3_INVALID_ARGUMENT","R2_S3_INVALID_REQUEST","R2_S3_INVALID_BUCKET","R2_S3_INVALID_OBJECT","R2_S3_DIGEST","R2_S3_UNSUPPORTED","R2_S3_REQUEST_TIME","R2_S3_ACCESS_DENIED","R2_S3_CLIENT_DISCONNECT","R2_S3_INCOMPLETE_BODY","R2_S3_NON_XML_400","SNAPSHOT_CHANGED"])
export function freeVerificationDiagnostic(error){
 const code=typeof error?.message==='string'&&error.message.startsWith('V2_FREE_WORKER_DENIED:')?error.message.slice('V2_FREE_WORKER_DENIED:'.length):''
 return safeCodes.has(code)?code:null
}
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
const hash=async bytes=>hex(await crypto.subtle.digest('SHA-256',typeof bytes==='string'?enc.encode(bytes):bytes))
async function hmac(key,message){return new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(message)))}
function canon(v){if(Array.isArray(v))return '['+v.map(canon).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';return JSON.stringify(v)}
async function bounded(r,limit,allowError=false){
 if((!r.ok&&!allowError)||!r.body)deny()
 const n=r.headers.get('content-length')
 if(n!==null&&(!/^\d+$/.test(n)||Number(n)>limit))deny()
 const reader=r.body.getReader();const chunks=[];let size=0,timer
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('DENIED')),12000)})
 try{while(true){const {done,value}=await Promise.race([reader.read(),deadline]);if(done)break;size+=value.byteLength;if(size>limit)deny();chunks.push(value)}}finally{clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock()}
 if(n!==null&&!r.headers.get('content-encoding')&&size!==Number(n))deny()
 const out=new Uint8Array(size);let off=0;for(const x of chunks){out.set(x,off);off+=x.length}return out
}
// R2 returns S3 errors as XML. Map only known codes/known message categories.
// Never return or log raw XML, credentials, headers, URL, signature or object key.
async function r2BadRequestDiagnostic(r){
 try{
  const xml=new TextDecoder('utf-8',{fatal:true}).decode(await bounded(r,8192,true))
  if(!/<Error(?:\s[^>]*)?>[\s\S]*<\/Error\s*>/i.test(xml))return 'R2_S3_NON_XML_400'
  const code=xml.match(/<Code>\s*([A-Za-z0-9]+)\s*<\/Code>/)?.[1]
  const msg=xml.match(/<Message>([\s\S]{0,2048}?)<\/Message>/)?.[1]||''
  const map={InvalidAccessKeyId:'R2_S3_INVALID_ACCESS_KEY',AuthorizationHeaderMalformed:'R2_S3_INVALID_AUTH_HEADER',InvalidAuthorization:'R2_S3_INVALID_AUTH_HEADER',SignatureDoesNotMatch:'R2_S3_SIGNATURE_MISMATCH',InvalidBucketName:'R2_S3_INVALID_BUCKET',InvalidObjectName:'R2_S3_INVALID_OBJECT',InvalidDigest:'R2_S3_DIGEST',BadDigest:'R2_S3_DIGEST',XAmzContentSHA256Mismatch:'R2_S3_DIGEST',NotImplemented:'R2_S3_UNSUPPORTED',UnsupportedOperation:'R2_S3_UNSUPPORTED',RequestTimeTooSkewed:'R2_S3_REQUEST_TIME',RequestExpired:'R2_S3_REQUEST_TIME',ExpiredRequest:'R2_S3_REQUEST_TIME',AccessDenied:'R2_S3_ACCESS_DENIED',Unauthorized:'R2_S3_ACCESS_DENIED',ClientDisconnect:'R2_S3_CLIENT_DISCONNECT',IncompleteBody:'R2_S3_INCOMPLETE_BODY'}
  if(Object.hasOwn(map,code))return map[code]
  if(code==='InvalidArgument'||code==='InvalidRequest'){
   if(/access[ -]?key(?:[ -]?id)?|credential.{0,40}(?:invalid|malformed|length|format)/i.test(msg))return 'R2_S3_INVALID_ACCESS_KEY'
   if(/authorization|signedheaders|signed headers|credential scope/i.test(msg))return 'R2_S3_INVALID_AUTH_HEADER'
   if(/not supported|unsupported|not implemented/i.test(msg))return 'R2_S3_UNSUPPORTED'
   return code==='InvalidArgument'?'R2_S3_INVALID_ARGUMENT':'R2_S3_INVALID_REQUEST'
  }
  return 'R2_HTTP_400'
 }catch{return 'R2_HTTP_400'}
}
export function createFreeR2Reader({accountId,accessKeyId,secretAccessKey,fetchImpl=fetch,now=()=>new Date()}){
 if(!ACCOUNT.test(accountId||'')||typeof accessKeyId!=='string'||accessKeyId.length<10||typeof secretAccessKey!=='string'||secretAccessKey.length<20)deny()
 return async(key,proof)=>{
  let failure='R2_SIGNING'
  try{
   if(/[\s,=\/]/.test(accessKeyId)||/\s/.test(secretAccessKey)){failure='R2_CREDENTIAL_FORMAT';deny()}
   if(!KEY.test(key||'')||!ETAG.test(proof?.etag||'')||!Number.isInteger(proof.bytes)||proof.bytes<12||proof.bytes>MAX)deny()
   const host=accountId+'.r2.cloudflarestorage.com',path='/amphon-evidence-staged-private/'+key.split('/').map(encodeURIComponent).join('/')
   const stamp=now().toISOString().replace(/[:-]|\.\d{3}/g,''),date=stamp.slice(0,8),scope=date+'/auto/s3/aws4_request',empty=await hash('')
   const headers={host,'if-match':proof.etag,'x-amz-content-sha256':empty,'x-amz-date':stamp}
   const names=Object.keys(headers).sort(),signed=names.join(';'),canonical=names.map(k=>k+':'+headers[k]+'\n').join('')
   const req=['GET',path,'',canonical,signed,empty].join('\n')
   const signing=await hmac(await hmac(await hmac(await hmac(enc.encode('AWS4'+secretAccessKey),date),'auto'),'s3'),'aws4_request')
   const signature=hex(await hmac(signing,['AWS4-HMAC-SHA256',stamp,scope,await hash(req)].join('\n')))
   failure='R2_TRANSPORT'
   const r=await fetchImpl('https://'+host+path,{method:'GET',headers:{'accept-encoding':'identity','if-match':proof.etag,'x-amz-content-sha256':empty,'x-amz-date':stamp,authorization:'AWS4-HMAC-SHA256 Credential='+accessKeyId+'/'+scope+', SignedHeaders='+signed+', Signature='+signature},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
   // Request the exact uncompressed representation. An explicit identity
   // coding means no transformation; all other codings remain denied.
   failure=r.status===401||r.status===403?'R2_AUTH':r.status===412?'R2_PRECONDITION':r.status===400?'R2_HTTP_400':r.status===404?'R2_HTTP_404':r.status===429?'R2_HTTP_429':'R2_RESPONSE'
   const reject=(code)=>{failure=code;void r.body?.cancel().catch(()=>{});deny()}
   if(r.status===400){failure=await r2BadRequestDiagnostic(r);deny()}
   if(r.status!==200)reject(failure)
   if(r.headers.get('etag')!==proof.etag)reject('R2_ETAG')
   if(r.headers.get('content-type')!=='image/webp')reject('R2_MIME')
   const coding=r.headers.get('content-encoding')
   if(coding!==null&&coding.toLowerCase()!=='identity')reject('R2_ENCODING')
   failure='R2_BODY'
   const b=await bounded(r,proof.bytes)
   if(b.byteLength!==proof.bytes)deny()
   return b
  }catch{deny(failure)}
 }
}
export function createFreeLiveVersionReader({accountId,apiToken,fetchImpl=fetch}){
 if(!ACCOUNT.test(accountId||'')||typeof apiToken!=='string'||apiToken.length<20)deny()
 const url='https://api.cloudflare.com/client/v4/accounts/'+accountId+'/workers/scripts/amphon-co-th-production/deployments?per_page=10'
 return async()=>{
  let failure='LIVE_API_TRANSPORT'
  try{const r=await fetchImpl(url,{method:'GET',headers:{authorization:'Bearer '+apiToken},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})
   failure=r.status===401||r.status===403?'LIVE_API_AUTH':'LIVE_API_RESPONSE'
   const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bounded(r,131072)))
   const ds=v?.result?.deployments
   if(v?.success!==true||!Array.isArray(ds)||!ds.length||ds.some(d=>!Number.isFinite(Date.parse(d?.created_on))))deny()
   const d=[...ds].sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on))[0]
   if(!UUID.test(d.id||'')||d.versions?.length!==1||d.versions[0]?.percentage!==100||!UUID.test(d.versions[0]?.version_id||''))deny()
   return d.versions[0].version_id
  }catch{deny(failure)}
 }
}
function valid(stage,p){
 if(!stage||!p||!UUID.test(stage.stage_id||'')||!KEY.test(stage.key||'')||!ETAG.test(stage.etag||'')||!HASH.test(stage.digest||'')||!SHA.test(stage.target_sha||'')||p.stage_id!==stage.stage_id||p.digest!==stage.digest||p.etag!==stage.etag||p.target_sha!==stage.target_sha||canon(p.snapshot)!==canon(stage)||!UUID.test(p.build_id||'')||!UUID.test(p.version_id||'')||!Number.isInteger(p.bytes)||p.bytes<12||p.bytes>MAX||!Number.isInteger(p.width)||p.width<1||p.width>1400||!Number.isInteger(p.height)||p.height<1||p.width*p.height>25000000)deny()
}
export async function verifyFreeWorkerDerivative({loadTrusted,readPrivate,getLiveVersion}){
 try{
  // loadTrusted is owner/session-bound private DB transport, never browser input.
  // It must debit a bounded pilot budget BEFORE returning the first snapshot.
  const first=await loadTrusted()
  try{valid(first.stage,first.proof)}catch{deny('PROOF_INVALID')}
  if(await getLiveVersion()!==first.proof.version_id)deny('LIVE_VERSION_MISMATCH')
  const bytes=await readPrivate(first.stage.key,first.proof)
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==first.proof.bytes||await hash(bytes)!==first.stage.digest)deny('R2_BYTES_MISMATCH')
  const again=await loadTrusted()
  try{valid(again.stage,again.proof)}catch{deny('SNAPSHOT_CHANGED')}
  if(canon(first)!==canon(again))deny('SNAPSHOT_CHANGED')
  if(await getLiveVersion()!==first.proof.version_id)deny('LIVE_VERSION_MISMATCH')
  return {stage:first.stage,bytes,format:'webp',metadata_stripped:true,width:first.proof.width,height:first.proof.height}
 }catch(e){deny(freeVerificationDiagnostic(e)||undefined)}
}
