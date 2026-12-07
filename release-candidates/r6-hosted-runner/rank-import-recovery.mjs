import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { bangkokDay, uniformReceipt } from './rank-time.mjs'

// Offline preflight and reconciliation only. No network, database adapter,
// SQL execution, credentials, deployment, or production-write code.
const registration=JSON.parse(readFileSync(new URL('./rank-project-registration.json',import.meta.url),'utf8'))
const expected=new Set(registration.keywords)
const source='SYNTHETIC_PROVIDER_OBSERVATION'
const date=v=>typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v
const exactKeywords=keys=>Array.isArray(keys)&&keys.length===expected.size&&new Set(keys).size===expected.size&&keys.every(k=>expected.has(k))
const sameLocation=loc=>Array.isArray(loc)&&loc.length===1&&loc[0]?.lang==='en'&&loc[0]?.loc_id===9001
const sameScope=r=>r?.site_id==='lab-site-01'&&r.provider_project_id===registration.id&&r.location_id===9001&&r.language_code==='en'&&r.device==='DESKTOP'&&r.source===source
const safeUrl=v=>{if(typeof v!=='string'||v.length>2000||/[\s\x00-\x1f\x7f]/.test(v))return false;try{const u=new URL(v);return u.protocol==='https:'&&['synthetic-rank.example.invalid','www.synthetic-rank.example.invalid'].includes(u.hostname)&&!u.username&&!u.password&&!u.port;}catch{return false;}}
const digest=rows=>createHash('sha256').update(JSON.stringify([...rows].sort((a,b)=>a.keyword<b.keyword?-1:a.keyword>b.keyword?1:0).map(r=>[r.site_id,r.provider_project_id,r.keyword,r.location_id,r.language_code,r.device,r.source,r.status,r.serp_date,r.position,r.ranking_url]))).digest('hex')
const validDailyRow=(r,checkedOn)=>{
 if(!sameScope(r)||!expected.has(r.keyword))return false
 if(r.status==='PENDING'||r.status==='UNSTABLE')return r.position===null&&r.serp_date===null&&r.ranking_url===null
 if(!date(r.serp_date)||r.serp_date>checkedOn)return false
 if(r.status==='NOT_RANKING_TOP_100')return r.position===null&&r.ranking_url===null
 return r.status==='RANKED'&&Number.isInteger(r.position)&&r.position>=1&&r.position<=100&&safeUrl(r.ranking_url)
}
const validCheckedAt=(value,day)=>bangkokDay(value)===day
const empty=()=>({ranked:0,top10:0,notTop100:0,pending:0,unstable:0})
const locked={mode:'OFFLINE_DRAFT_ONLY',production_write_allowed:false,production_writes:0}
export function preflight(input){
 const errors=[],rows=[],counts=empty(); const p=input?.project,r=input?.report,asOf=input?.observed_on
 const fail=x=>errors.push(x)
 // Accept the synthetic fixture format and its pinned registration
 // without accepting scope overrides from input.
 if(!date(asOf))fail('BAD_CHECK_DATE')
 if(!p||p.id!==registration.id||p.domain!==registration.domain||p.status!=='active')fail('PROJECT_MISMATCH')
 if(!sameLocation(p?.locations)||p?.device!=='desktop')fail('PROJECT_SCOPE_MISMATCH')
 if(!exactKeywords(p?.keywords)||p?.limit!==25||p?.used!==25)fail('REGISTRATION_MISMATCH')
 if(r?.done!==true)fail('REPORT_NOT_FINAL')
 if(r?.pending_update!==undefined&&r.pending_update!==false)fail('PROVIDER_UPDATE_PENDING_OR_INVALID')
 if(!date(r?.start_date)||!date(r?.end_date)||!date(asOf)||r.start_date>r.end_date||r.end_date!==asOf)fail('BAD_REPORT_RANGE')
 if(r?.next_update!==undefined&&!date(r.next_update))fail('BAD_NEXT_UPDATE')
 if(!Array.isArray(r?.keywords)||r.keywords.length!==25)fail('ROW_COUNT_NOT_25')
 const seen=new Set()
 for(const row of Array.isArray(r?.keywords)?r.keywords:[]){
   const k=row?.keyword
   if(!expected.has(k)||seen.has(k)){fail('UNEXPECTED_OR_DUPLICATE_KEYWORD:'+String(k));continue}
   seen.add(k)
   if(row.language!=='en'||row.loc_id!==9001){fail('ROW_SCOPE_MISMATCH:'+k);continue}
   const n=row.new_position
   const common={site_id:'lab-site-01',provider_project_id:registration.id,keyword:k,location_id:9001,language_code:'en',device:'DESKTOP',source}
   if(row.status==='pending'||row.status==='unstable'){
     // Do not silently discard a contradictory new_position, nor use old_position.
     if(n!==null){fail('UNRESOLVED_WITH_POSITION:'+k);continue}
     const status=row.status==='pending'?'PENDING':'UNSTABLE'
     if(status==='PENDING')counts.pending++;else counts.unstable++
     rows.push({...common,status,serp_date:null,position:null,ranking_url:null});continue
   }
   if(row.status!=='ok'||!n||!date(n.date)||!date(asOf)||!date(r.start_date)||n.date<r.start_date||n.date>asOf){fail('INVALID_STATE_OR_DATE:'+k);continue}
   if(n.position===null&&n.url===null){counts.notTop100++;rows.push({...common,status:'NOT_RANKING_TOP_100',serp_date:n.date,position:null,ranking_url:null});continue}
   if(!Number.isInteger(n.position)||n.position<1||n.position>100||!safeUrl(n.url)){fail('INVALID_RANK_OR_URL:'+k);continue}
   counts.ranked++;if(n.position<=10)counts.top10++
   rows.push({...common,status:'RANKED',serp_date:n.date,position:n.position,ranking_url:n.url})
 }
 if(seen.size!==25||rows.length!==25)fail('INCOMPLETE_BATCH')
 const success=errors.length===0
 // Fail closed: invalid batches have no candidate rows and no digest.
 return {...locked,schema:'lab.rank-recovery.r4',observed_on:asOf,status:success?'DRAFT_VALID_25_OF_25_SCHEMA_HOLD':'HOLD_INVALID_BATCH',counts:success?counts:null,expected_count:25,received_count:Array.isArray(r?.keywords)?r.keywords.length:0,candidate_count:success?25:0,rows:success?rows:[],batch_sha256:success?digest(rows):null,errors,next_update:r?.next_update??null,requires:['FRESH_TRUSTED_PROVIDER_READ','OWNER_APPROVAL','DATABASE_CONSTRAINT_AND_ACL_QA','HUB_INTEGRATION_AND_BROWSER_QA','ATOMIC_INSERT_AND_READBACK_QA']}
}
export function reconcileDaily(candidate,existing,checkedOn){
 // Pure plan. Only after a separately approved fresh provider read should a trusted
 // writer stamp actual checked_at and run this check inside a locked DB transaction.
 if(!date(checkedOn)||!candidate||candidate.observed_on!==checkedOn||candidate.status!=='DRAFT_VALID_25_OF_25_SCHEMA_HOLD'||!Array.isArray(candidate.rows)||!exactKeywords(candidate.rows.map(r=>r?.keyword))||!candidate.rows.every(r=>validDailyRow(r,checkedOn))||candidate.batch_sha256!==digest(candidate.rows))return {...locked,decision:'HOLD_INVALID_CANDIDATE'}
 if(!Array.isArray(existing))return {...locked,decision:'HOLD_MISSING_LEDGER_READ'}
 if(existing.length===0)return {...locked,decision:'DRAFT_INSERT_ALL_25_OR_NONE',expected_digest:candidate.batch_sha256,expected_count:25}
 if(!exactKeywords(existing.map(r=>r?.keyword))||!existing.every(r=>validDailyRow(r,checkedOn)&&r.checked_on===checkedOn&&validCheckedAt(r.checked_at,checkedOn)))return {...locked,decision:'HOLD_PARTIAL_OR_WRONG_SCOPE'}
 if(!uniformReceipt(existing,existing[0]?.checked_at))return {...locked,decision:'HOLD_MIXED_BATCH_TIMESTAMPS'}
 if(digest(existing)!==candidate.batch_sha256)return {...locked,decision:'HOLD_SAME_DAY_CONFLICT_NO_OVERWRITE'}
 return {...locked,decision:'EXACT_REPLAY_NO_WRITE',verified_count:25}
}
export function verifyReadback(candidate,rows,checkedOn){
 const p=reconcileDaily(candidate,rows,checkedOn)
 return {...locked,verified:p.decision==='EXACT_REPLAY_NO_WRITE',decision:p.decision,verified_count:p.verified_count??0}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [input,out]=process.argv.slice(2);if(!input||!out)throw Error('Usage: node rank-import-recovery.mjs evidence.json result.json')
 const r=preflight(JSON.parse(readFileSync(input,'utf8')));writeFileSync(out,JSON.stringify(r,null,2)+'\n');console.log(r.status,JSON.stringify(r.counts),'writes=0');if(r.errors.length)process.exitCode=1
}
