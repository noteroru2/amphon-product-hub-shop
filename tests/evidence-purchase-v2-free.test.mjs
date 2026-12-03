import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {verifyFreeSharpProof} from '../scripts/evidence-purchase-v2-free-proof.mjs'
import {createFreeR2Reader,createFreeLiveVersionReader,verifyFreeWorkerDerivative} from '../workers/evidence-publisher/purchase-v2-free-verifier.mjs'
const e='11111111-1111-4111-8111-111111111111',i='22222222-2222-4222-8222-222222222222',u='33333333-3333-4333-8333-333333333333',o='44444444-4444-4444-8444-444444444444',v='55555555-5555-4555-8555-555555555555',q='66666666-6666-4666-8666-666666666666',b='77777777-7777-4777-8777-777777777777'
const sha='a'.repeat(40),account='b'.repeat(32),t='2026-11-28T12:00:00Z',path=encodeURI('/บริการ/รับซื้อโน๊ตบุ๊ค'),key='evidence/'+e+'/'+i+'.webp',etag='"synthetic-etag"'
const bytes=await sharp({create:{width:48,height:32,channels:3,background:'#999999'}}).webp().toBuffer(),digest=createHash('sha256').update(bytes).digest('hex')
function snapshot(){return {request:{id:q,status:'DRAFT_PR_OPEN',claim_kind:'VERIFIED_TRANSACTION',evidence_id:e,image_id:i,private_media_key:key,requested_by:u,site_id:'amphon',page_path:path},evidence:{id:e,kind:'purchase',category:'notebook',status:'APPROVED',transaction_verified:true,permission_confirmed:true,privacy_reviewed:true,approved_at:t},image:{id:i,evidence_id:e,approved_for_public:true},requester:{id:u,role:'owner',active:true},mapping:{enabled:true,site_id:'amphon',page_path:path,expected_base_sha:sha},project:{production_repo:'noteroru2/amphon.co.th',production_branch:'release/cloudflare-unified-astro7-20261118',mapping_status:'VERIFIED',central_deploy_allowed:false},site:{id:'amphon',enabled:true}}}
function proofFixture({edit=()=>{},after=()=>{},read=()=>bytes,live=()=>sha}={}){
 let loads=0,saves=0,reads=0
 const run=()=>verifyFreeSharpProof({requestId:q,buildId:b,versionId:v,runId:'1234',
 store:{async loadSnapshot(){const s=snapshot();edit(s);if(++loads>1)after(s);return s},operations:{async forRequest(){return [{id:o,kind:'STAGE',state:'DONE',request_id:q,key,digest,consent_at:t,checkpoints:{object:{sha256:digest,bytes:bytes.length,etag}}}]}}},
 readPrivate:async(k,opt)=>{reads++;assert.equal(k,key);assert.deepEqual(opt,{bytes:bytes.length,etag});return read()},
 getLiveSha:async()=>live(),saveProof:async p=>{saves++;assert.deepEqual(p,{p_request:q,p_stage:o,p_digest:digest,p_etag:etag,p_bytes:bytes.length,p_width:48,p_height:32,p_sha:sha,p_build:b,p_version:v,p_run:'1234'});return {status:'SHARP_PROOF_PRIVATE_ONLY',media_public:false,production_deployed:false}}
 })
 return {run,counts:()=>({loads,saves,reads})}
}
test('protected proof fully decodes the real synthetic WebP and writes only the private proof',async()=>{const f=proofFixture();assert.deepEqual(await f.run(),{status:'SHARP_PROOF_PRIVATE_ONLY',media_public:false,production_deployed:false});assert.deepEqual(f.counts(),{loads:2,saves:1,reads:1})})
test('proof excludes sales and refuses changed source, wrong bytes and drift before save',async()=>{for(const opts of [{edit:s=>s.evidence.kind='sale'},{edit:s=>s.request.claim_kind='ASSESSMENT_ONLY'},{after:s=>s.evidence.permission_confirmed=false},{read:()=>Buffer.alloc(bytes.length)},{live:()=> 'c'.repeat(40)}]){const f=proofFixture(opts);await assert.rejects(f.run());assert.equal(f.counts().saves,0)}})
const stage={evidence_id:e,stage_id:o,digest,target_sha:sha,key,etag,revision:[t]}
const proof={stage_id:o,snapshot:stage,digest,etag,bytes:bytes.length,width:48,height:32,target_sha:sha,build_id:b,version_id:v}
function workerFixture({edit=()=>{},after=()=>{},read=()=>bytes,live=()=>v}={}){
 let loads=0,reads=0
 const run=()=>verifyFreeWorkerDerivative({loadTrusted:async()=>{const s=structuredClone({stage,proof});edit(s);if(++loads>1)after(s);return s},readPrivate:async(k,p)=>{reads++;assert.equal(k,key);assert.equal(p.etag,etag);return read()},getLiveVersion:async()=>live()})
 return {run,reads:()=>reads}
}
test('Worker validates full hash and exact proof without importing Sharp',async()=>{const f=workerFixture(),r=await f.run();assert.deepEqual(r.bytes,bytes);assert.equal(r.width,48);assert.equal(r.metadata_stripped,true);assert.equal(f.reads(),1)})
test('Worker rejects missing proof, over-budget image, changed digest, revision, deployment and bytes',async()=>{for(const opts of [{edit:s=>s.proof=null},{edit:s=>s.proof.bytes=1048577},{edit:s=>s.proof.digest='f'.repeat(64)},{after:s=>s.stage.revision=['changed']},{read:()=>Buffer.alloc(bytes.length)},{live:()=>q}])await assert.rejects(workerFixture(opts).run(),/V2_FREE_WORKER_DENIED/)})
test('R2 reader uses conditional signed GET and rejects response mismatch',async()=>{const make=changed=>createFreeR2Reader({accountId:account,accessKeyId:'synthetic-read-access',secretAccessKey:'synthetic-read-secret-000000',fetchImpl:async(url,opts)=>{assert.equal(url,'https://'+account+'.r2.cloudflarestorage.com/amphon-evidence-staged-private/'+key);assert.equal(opts.method,'GET');assert.equal(opts.headers['if-match'],etag);assert.match(opts.headers.authorization,/SignedHeaders=host;if-match;x-amz-content-sha256;x-amz-date/);return new Response(bytes,{headers:{'content-type':'image/webp',etag:changed?'"changed"':etag,'content-length':String(bytes.length)}})}});assert.deepEqual(await make(false)(key,proof),new Uint8Array(bytes));await assert.rejects(make(true)(key,proof));await assert.rejects(make(false)(key,{...proof,bytes:1048577}));await assert.rejects(make(false)(key,{...proof,bytes:bytes.length-1}));await assert.rejects(make(false)(key,{...proof,bytes:bytes.length+1}))})
test('live Worker verification refuses split traffic',async()=>{const make=versions=>createFreeLiveVersionReader({accountId:account,apiToken:'synthetic-cloudflare-token',fetchImpl:async()=>Response.json({success:true,result:{deployments:[{id:q,created_on:t,versions}]}})});assert.equal(await make([{version_id:v,percentage:100}])(),v);await assert.rejects(make([{version_id:v,percentage:90},{version_id:q,percentage:10}])())})

test('R2 requests identity representation, accepts only exact identity bytes and gives safe fixed failure codes',async()=>{
 const make=(headers={},status=200,body=bytes)=>createFreeR2Reader({accountId:account,accessKeyId:'synthetic-read-access',secretAccessKey:'synthetic-read-secret-000000',fetchImpl:async(url,opts)=>{
  assert.equal(opts.headers['accept-encoding'],'identity');assert.equal(opts.headers['if-match'],etag)
  assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store')
  return new Response(body,{status,headers:{'content-type':'image/webp',etag,'content-length':String(bytes.length),...headers}})
 }})
 assert.deepEqual(await make({'content-encoding':'identity'})(key,proof),new Uint8Array(bytes))
 for(const [headers,status,code] of [
  [{},400,'R2_S3_NON_XML_400'],[{},404,'R2_HTTP_404'],[{},429,'R2_HTTP_429'],
  [{etag:'"changed"'},200,'R2_ETAG'],[{'content-type':'application/octet-stream'},200,'R2_MIME'],
  [{'content-encoding':'gzip'},200,'R2_ENCODING'],[{'content-encoding':'br'},200,'R2_ENCODING'],
  [{'content-length':String(bytes.length+1)},200,'R2_BODY']
 ])await assert.rejects(make(headers,status)(key,proof),{message:'V2_FREE_WORKER_DENIED:'+code})
 await assert.rejects(make({},200,bytes.subarray(0,bytes.length-1))(key,proof),/V2_FREE_WORKER_DENIED:R2_BODY/)
})

test('R2 HTTP 400 diagnostics map only fixed S3 codes and never expose XML or credentials',async()=>{
 const make=(xml,headers={})=>createFreeR2Reader({accountId:account,accessKeyId:'synthetic-read-access',secretAccessKey:'synthetic-read-secret-000000',fetchImpl:async()=>new Response(xml,{status:400,headers:{'content-type':'application/xml',...headers}})})
 const xml=(code,msg='private secret not for output')=>'<Error><Code>'+code+'</Code><Message>'+msg+'</Message><RequestId>private-id</RequestId></Error>'
 for(const [body,code] of [
  [xml('InvalidAccessKeyId'),'R2_S3_INVALID_ACCESS_KEY'],[xml('AuthorizationHeaderMalformed'),'R2_S3_INVALID_AUTH_HEADER'],
  [xml('InvalidArgument','Credential has invalid access key ID format: private-data'),'R2_S3_INVALID_ACCESS_KEY'],
  [xml('InvalidArgument','Authorization header missing private-data'),'R2_S3_INVALID_AUTH_HEADER'],
  [xml('InvalidRequest','Header not supported: private-data'),'R2_S3_UNSUPPORTED'],
  [xml('InvalidArgument'),'R2_S3_INVALID_ARGUMENT'],[xml('InvalidRequest'),'R2_S3_INVALID_REQUEST'],
  [xml('SignatureDoesNotMatch'),'R2_S3_SIGNATURE_MISMATCH'],[xml('InvalidDigest'),'R2_S3_DIGEST'],
  [xml('ClientDisconnect'),'R2_S3_CLIENT_DISCONNECT'],[xml('IncompleteBody'),'R2_S3_INCOMPLETE_BODY'],
  [xml('SecretValue'),'R2_HTTP_400'],['<html>private-data</html>','R2_S3_NON_XML_400'],
  [xml('InvalidArgument','x'.repeat(9000)),'R2_HTTP_400']
 ])await assert.rejects(make(body)(key,proof),{message:'V2_FREE_WORKER_DENIED:'+code})
 let calls=0
 const bad=createFreeR2Reader({accountId:account,accessKeyId:'synthetic bad key',secretAccessKey:'synthetic-read-secret-000000',fetchImpl:async()=>{calls++;throw Error('not called')}})
 await assert.rejects(bad(key,proof),{message:'V2_FREE_WORKER_DENIED:R2_CREDENTIAL_FORMAT'});assert.equal(calls,0)
})
