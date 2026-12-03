import test from 'node:test'
import assert from 'node:assert/strict'
import {createVerifiedOwnerTransport,createPrivateR2Reader,createLiveSourceVerifier} from '../scripts/evidence-purchase-v2-runtime.mjs'
const u='33333333-3333-4333-8333-333333333333',s='77777777-7777-4777-8777-777777777777',v='44444444-4444-4444-8444-444444444444',d='55555555-5555-4555-8555-555555555555',b='66666666-6666-4666-8666-666666666666',sha='a'.repeat(40),account='b'.repeat(32),tag='c'.repeat(32),url='https://synthetic.supabase.co',now=()=>Date.parse('2026-12-03T00:00:00Z')
function bearer(changes={}){return 'Bearer '+Buffer.from('{"alg":"ES256"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:u,session_id:s,role:'authenticated',aud:'authenticated',iss:url+'/auth/v1',exp:now()/1000+120,...changes})).toString('base64url')+'.synthetic'}
function authFixture({login='evidence_v2_login',owner=true,user=u,fetchStatus=200}={}){
 const events=[]
 const pool={async connect(){return {async query(sql,args){events.push(sql);if(sql.includes('session_user::text'))return {rows:[{login,rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,rolreplication:false}]};if(sql==='select current_user::text as role')return {rows:[{role:'evidence_v2_runtime'}]};if(sql.includes('set_config')){assert.equal(JSON.parse(args[0]).sub,u);assert.equal(JSON.parse(args[0]).session_id,s)}if(sql.includes('verify_purchase_v2_actor')){if(!owner)throw Error('DENIED');return {rows:[{actor:{owner_id:u,session_id:s}}]}}return {rows:[]}},release(discard){events.push('release:'+discard)}}}}
 const transport=createVerifiedOwnerTransport({supabaseUrl:url,publishableKey:'sb_publishable_synthetic',pool,now,fetchImpl:async(path,opts)=>{events.push('AUTH');assert.equal(path,url+'/auth/v1/user');assert.equal(opts.redirect,'error');assert.match(opts.headers.authorization,/^Bearer /);return Response.json({id:user,role:'authenticated'},{status:fetchStatus})}})
 return {transport,events}
}
test('real Auth endpoint must succeed before DB owner check; claims scoped to transaction',async()=>{const f=authFixture();const ctx=await f.transport.authenticateOwner(bearer());assert.equal(ctx.ownerId,u);assert.equal(f.events[0],'AUTH');assert.ok(f.events.includes('COMMIT'));await f.transport.withOwnerTransaction(ctx,async()=>true);assert.equal(f.events.filter(x=>x==='COMMIT').length,2);await assert.rejects(f.transport.withOwnerTransaction({...ctx},async()=>true));assert.equal(f.events.filter(x=>x==='COMMIT').length,2)})
test('reject wrong issuer/expired/wrong role before auth, Auth mismatch before DB, inactive owner or privileged login',async()=>{
 for(const change of [{iss:'https://other.supabase.co/auth/v1'},{exp:now()/1000-1},{role:'service_role'}]){const f=authFixture();await assert.rejects(f.transport.authenticateOwner(bearer(change)));assert.deepEqual(f.events,[])}
 for(const opts of [{fetchStatus:401},{user:v}]){const f=authFixture(opts);await assert.rejects(f.transport.authenticateOwner(bearer()));assert.deepEqual(f.events,['AUTH'])}
 for(const opts of [{login:'postgres'},{owner:false}]){const f=authFixture(opts);await assert.rejects(f.transport.authenticateOwner(bearer()));assert.ok(f.events.includes('ROLLBACK'));assert.ok(!f.events.includes('COMMIT'))}
})
test('rollback after adapter rejection',async()=>{const f=authFixture(),ctx=await f.transport.authenticateOwner(bearer());await assert.rejects(f.transport.withOwnerTransaction(ctx,async()=>{throw Error('private detail')}),/PURCHASE_V2_RUNTIME_DENIED/);assert.deepEqual(f.events.slice(-2),['ROLLBACK','release:false'])})
const key='evidence/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp',etag='"synthetic"',bytes=Buffer.alloc(24,1)
function r2Fixture({returnedEtag=etag,type='image/webp',status=200}={}){
 let calls=0
 const reader=createPrivateR2Reader({accountId:account,accessKeyId:'read-only-synthetic',secretAccessKey:'synthetic-read-only-secret',now:()=>new Date(now()),fetchImpl:async(path,opts)=>{calls++;assert.equal(path,'https://'+account+'.r2.cloudflarestorage.com/amphon-evidence-staged-private/'+key);assert.equal(opts.method,'GET');assert.equal(opts.headers['if-match'],etag);assert.match(opts.headers.authorization,/SignedHeaders=host;if-match;x-amz-content-sha256;x-amz-date/);assert.equal(opts.redirect,'error');return new Response(bytes,{status,headers:{'content-type':type,etag:returnedEtag,'content-length':String(bytes.length)}})}})
 return {reader,calls:()=>calls}
}
test('R2 exact conditional GET only with bounded response',async()=>{const f=r2Fixture();assert.deepEqual(await f.reader(key,{maxBytes:8388608,expectedEtag:etag}),bytes);await assert.rejects(f.reader('../other',{maxBytes:8388608,expectedEtag:etag}));assert.equal(f.calls(),1)})
test('R2 changed ETag, MIME or status denied',async()=>{for(const opts of [{returnedEtag:'"changed"'},{type:'text/html'},{status:412}]){const f=r2Fixture(opts);await assert.rejects(f.reader(key,{maxBytes:8388608,expectedEtag:etag}))}})
function cfFixture({buildOutcome='success',logVersion=v,extraVersion=null,repo='amphon.co.th'}={}){
 let deployments=[{id:d,created_on:'2026-12-02T00:00:00Z',versions:[{version_id:v,percentage:100}]}],calls=[]
 const verify=createLiveSourceVerifier({accountId:account,workerTag:tag,buildId:b,apiToken:'synthetic-cloudflare-read-token',fetchImpl:async(path,opts)=>{
  calls.push(path);assert.equal(opts.headers.authorization,'Bearer synthetic-cloudflare-read-token');let result
  if(path.endsWith('/builds/builds/'+b))result={build_uuid:b,status:'stopped',build_outcome:buildOutcome,trigger:{external_script_id:tag},build_trigger_metadata:{repo_name:repo,provider_account_name:'noteroru2',branch:'release/cloudflare-unified-astro7-20261118',commit_hash:sha}}
  else if(path.endsWith('/logs'))result={lines:[[0,'build started']],cursor:'next',truncated:true}
  else if(path.endsWith('/logs?cursor=next'))result={lines:[[1,'Version ID: '+logVersion],...(extraVersion?[[2,'Version ID: '+extraVersion]]:[])],cursor:null,truncated:false}
  else if(path.includes('/workers/scripts/amphon-co-th-production/deployments'))result={deployments}
  else throw Error('unexpected request')
  return Response.json({success:true,result})
 }})
 return {verify,calls,change:x=>{deployments=x}}
}
test('successful provider build log exact version ties live single deployment to commit; rechecks deployment',async()=>{const f=cfFixture();assert.equal(await f.verify(),sha);assert.equal(await f.verify(),sha);assert.equal(f.calls.filter(x=>x.includes('/logs')).length,2);assert.equal(f.calls.filter(x=>x.includes('/deployments')).length,2);f.change([{id:d,created_on:'2026-12-03T00:00:00Z',versions:[{version_id:s,percentage:100}]}]);await assert.rejects(f.verify())})
test('failed build, wrong repository, ambiguous log or split traffic cannot authorize',async()=>{for(const opts of [{buildOutcome:'fail'},{repo:'other'},{logVersion:s},{extraVersion:s}])await assert.rejects(cfFixture(opts).verify());const f=cfFixture();f.change([{id:d,created_on:'2026-12-03T00:00:00Z',versions:[{version_id:v,percentage:90},{version_id:s,percentage:10}]}]);await assert.rejects(f.verify())})
