// Draft server handler; no registered route or production credentials.
// Dependencies are server composition only. withOwner must verify bearer via Auth,
// bind live session and least privilege DB transaction; never trust browser claims.
import {randomBytes,createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {inspectReviewedDerivative} from './evidence-purchase-v2-derivative.mjs'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const HASH=/^[a-f0-9]{64}$/
const SHA=/^[a-f0-9]{40}$/
const keys=['brand','province','method','title','specs','condition','summary']
const origin='https://hub.amphon.co.th'
const deny=()=>{throw Error('DENIED')}
const digestTicket=t=>createHash('sha256').update(t).digest('hex')
export function createOwnerReviewHandler({withOwner,loadStage,readPrivateDerivative,getLiveSourceSha,tickets,recordAndValidate,now=Date.now,enabled=false}){
 const headers={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':origin,'Vary':'Origin, Authorization','Access-Control-Expose-Headers':'x-amphon-derivative-sha256, x-amphon-review-ticket'}
 async function verify(ctx,id){
  const s=await loadStage(ctx,id)
  if(!s||s.evidence_id!==id||!UUID.test(s.stage_id||'')||!HASH.test(s.digest||'')||!SHA.test(s.target_sha||'')||!/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/.test(s.key||'')||typeof s.etag!=='string'||!s.etag||await getLiveSourceSha()!==s.target_sha)deny()
  const bytes=await readPrivateDerivative(s.key,{maxBytes:8388608,expectedEtag:s.etag})
  await inspectReviewedDerivative(bytes,s.digest)
  if(!isDeepStrictEqual(s,await loadStage(ctx,id))||await getLiveSourceSha()!==s.target_sha)deny()
  return {s,bytes}
 }
 return async request=>{
  if(enabled!==true||request.headers.get('origin')!==origin||new URL(request.url).pathname!=='/api/v2/owner-review'||new URL(request.url).search)return new Response(null,{status:404})
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type'}})
  if(request.method!=='POST')return new Response(null,{status:405,headers})
  try{
   const bearer=request.headers.get('authorization')||'';if(!/^Bearer [^\s]+$/.test(bearer))deny()
   const reader=request.body?.getReader();if(!reader)deny();let size=0;const chunks=[];let timer;const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('DENIED')),5000)});try{while(true){const {done,value}=await Promise.race([reader.read(),deadline]);if(done)break;size+=value.length;if(size>4096)deny();chunks.push(value)}}finally{clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock()}
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))deny()
   const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
   if(!input||typeof input!=='object'||Array.isArray(input)||!UUID.test(input.evidence_id||'')||!['preview','approve'].includes(input.action))deny()
   const allowed=input.action==='preview'?['action','evidence_id']:['action','evidence_id','ticket','digest','fields','attestations']
   if(Object.keys(input).sort().join(',')!==allowed.sort().join(','))deny()
   return await withOwner(bearer,async ctx=>{
    if(!UUID.test(ctx?.ownerId||'')||!UUID.test(ctx?.sessionId||''))deny()
    const {s,bytes}=await verify(ctx,input.evidence_id)
    if(input.action==='preview'){
     const ticket=randomBytes(32).toString('base64url')
     await tickets.issue(ctx,digestTicket(ticket),{ownerId:ctx.ownerId,sessionId:ctx.sessionId,snapshot:s,expires:now()+120000})
     return new Response(bytes,{headers:{...headers,'Content-Type':'image/webp','x-amphon-derivative-sha256':s.digest,'x-amphon-review-ticket':ticket}})
    }
    if(!/^[A-Za-z0-9_-]{43}$/.test(input.ticket||'')||input.digest!==s.digest||!Array.isArray(input.attestations)||input.attestations.length!==4||input.attestations.some(v=>v!==true)||!input.fields||Object.keys(input.fields).sort().join(',')!==keys.slice().sort().join(',')||keys.some(k=>typeof input.fields[k]!=='string'))deny()
    // Atomic one-use ticket consumption, bound to exact owner/session/snapshot.
    // Consume ticket, lock current snapshot, record and validate within ONE
    // server DB transaction. A failure rolls back the write and consumption.
    const result=await recordAndValidate(ctx,s,input.fields,input.attestations,digestTicket(input.ticket))
    if(result?.status!=='REVIEWED_CANDIDATE_ONLY'||result.public_release!==false||result.media_public!==false)deny()
    return Response.json({status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false},{headers})
   })
  }catch{return new Response(null,{status:403,headers})}
 }
}
