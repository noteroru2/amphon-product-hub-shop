import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Miniflare,Response as MFResponse} from 'miniflare'
import ts from 'typescript'
const origin='https://hub.synthetic.invalid',upstream='https://synthetic.supabase.co'
const E='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',I='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const input={evidence_id:E,image_id:I,targets:[{site_id:'amphon',page_path:'/synthetic'}]}
const entry=readFileSync(new URL('../workers/evidence-publisher/index.mjs',import.meta.url),'utf8').replace('../../src/lib/evidencePublisherPolicy.ts','./policy.mjs')
const policy=ts.transpileModule(readFileSync(new URL('../src/lib/evidencePublisherPolicy.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
test('actual Workerd queue, cancel, forbidden and nonfollow redirect with closed synthetic upstream',{timeout:60000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'amphon-publisher-workerd-'))
 const env={SUPABASE_URL:upstream,SUPABASE_PUBLISHABLE_KEY:'synthetic-public',ALLOWED_ORIGINS:origin,EVIDENCE_PUBLISHER_ENABLED:'YES_OWNER_ENABLED',EVIDENCE_PR_DISPATCH_ENABLED:'false'}
 const expected=[],unexpected=[]
 const outboundService=async request=>{
  const u=new URL(request.url),next=expected.shift()
  const valid=next&&u.origin===upstream&&u.pathname==='/rest/v1/rpc/evidence_publisher_queue'&&request.method==='POST'&&request.headers.get('authorization')==='Bearer synthetic-owner'&&request.headers.get('apikey')==='synthetic-public'
  if(!valid||JSON.stringify(await request.json())!==JSON.stringify(next.input)){unexpected.push(u.origin+u.pathname);return new MFResponse('unexpected',{status:500})}
  return new MFResponse(JSON.stringify(next.body),{status:next.status,headers:{'content-type':'application/json',...(next.headers||{})}})
 }
 const mf=new Miniflare({cf:false,workers:[{config:{name:'amphon-synthetic-publisher',compatibilityDate:'2026-11-01',manifest:{mainModule:'index.mjs',modulesRoot:dir,modules:{'index.mjs':{type:'esm',contents:entry},'policy.mjs':{type:'esm',contents:policy}}},env:Object.fromEntries(Object.entries(env).map(([k,value])=>[k,{type:'text',value}]))},dev:{rootPath:dir,outboundService:{type:'fetcher',handler:outboundService}}}]})
 const invoke=(path='/api/stage',payload=input,token='Bearer synthetic-owner',o=origin)=>mf.dispatchFetch('https://publisher.synthetic.invalid'+path,{method:'POST',headers:{origin:o,authorization:token,'content-type':'application/json'},body:JSON.stringify(payload)})
 const stage={p_action:'STAGE',p_input:input}
 try{
  expected.push({input:stage,status:200,body:{claim_kind:'ASSESSMENT_ONLY',requests:[{id:I,site_id:'amphon',page_path:'/synthetic',status:'PENDING_SOURCE_PR'}]}})
  let r=await invoke();assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).media_public,false)
  expected.push({input:{p_action:'CANCEL',p_input:{request_id:I}},status:200,body:{status:'CANCELLED'}})
  r=await invoke('/api/cancel',{request_id:I});assert.equal(r.status,200)
  expected.push({input:stage,status:403,body:{message:'private'}});r=await invoke();assert.equal(r.status,403);assert.equal((await r.json()).error,'FORBIDDEN')
  expected.push({input:stage,status:302,body:{},headers:{location:'https://redirect.invalid/never'}});r=await invoke();assert.equal(r.status,500)
  assert.equal((await invoke('/api/stage',input,'')).status,401)
  assert.equal((await invoke('/api/stage',input,'Bearer synthetic-owner','https://wrong.invalid')).status,403)
  assert.deepEqual(expected,[]);assert.deepEqual(unexpected,[])
 }finally{await mf.dispose();rmSync(dir,{recursive:true,force:true})}
})
