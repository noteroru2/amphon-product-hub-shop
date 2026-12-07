// Pure offline planner. NO DB client, no I/O, no credentials, no network.
// Do not execute these SQL statements against any real database without approval.
import { reconcileDaily, verifyReadback } from './rank-import-recovery.mjs'
import { bangkokDay, uniformReceipt } from './rank-time.mjs'
const project='r6-synthetic-provider-project-01'
const table='public.lab_rank_snapshots'
const columns='site_id,provider_project_id,keyword,location_id,language_code,device,checked_on,checked_at,serp_date,status,position,ranking_url,source'
// Return exact receipt strings; JS Date and some DB drivers truncate microseconds.
const receiptColumns=columns.replace('checked_at', `to_char(checked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS checked_at`).replace('checked_on', `to_char(checked_on,'YYYY-MM-DD') AS checked_on`).replace('serp_date', `to_char(serp_date,'YYYY-MM-DD') AS serp_date`)
const scopeWhere="site_id=$1 AND provider_project_id=$2 AND location_id=$3 AND language_code=$4 AND device=$5 AND checked_on=$6::date"
export function planDailyTransaction(candidate, existing, checkedOn){
  const decision=reconcileDaily(candidate,existing,checkedOn)
  const result={...decision,mode:'OFFLINE_REVIEW_ONLY',execution_allowed:false,production_writes:0,steps:[]}
  if(decision.decision!=='DRAFT_INSERT_ALL_25_OR_NONE') return result
  const values=['lab-site-01',project,9001,'en','DESKTOP',checkedOn]
  const lockKey=JSON.stringify(values)
  // Actual future executor MUST start its own transaction, acquire lock,
  // re-check DB time and scope, read the day inside that transaction, and
  // recompute reconcileDaily before using the INSERT. No ON CONFLICT UPDATE.
  result.steps=[
    {name:'BEGIN',sql:'BEGIN ISOLATION LEVEL READ COMMITTED',params:[]},
    {name:'LOCK_SCOPE',sql:'SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))',params:[lockKey]},
    {name:'CHECK_DB_TIME',sql:`WITH sample AS MATERIALIZED (SELECT clock_timestamp() AS observed_now) SELECT to_char(observed_now AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS observed_now, to_char((observed_now AT TIME ZONE 'Asia/Bangkok')::date,'YYYY-MM-DD') AS checked_on FROM sample`,params:[]},
    {name:'READ_SCOPE_IN_TRANSACTION',sql:`SELECT ${receiptColumns} FROM ${table} WHERE ${scopeWhere} ORDER BY keyword`,params:values},
    {name:'REVALIDATE',kind:'REQUIRED_APPLICATION_GATE',rule:'Matching synthetic receipt, Bangkok day, exact registry and locked re-read; only empty-day decision may continue. Exact replay exits without insert. Any conflict or malformed/partial data aborts.'},
    {name:'INSERT_25',sql:`INSERT INTO ${table} (${columns}) SELECT j.site_id,j.provider_project_id,j.keyword,j.location_id,j.language_code,j.device,$2::date,$3::timestamptz,j.serp_date,j.status,j.position,j.ranking_url,j.source FROM jsonb_to_recordset($1::jsonb) AS j(site_id text,provider_project_id text,keyword text,location_id integer,language_code text,device text,serp_date date,status text,position smallint,ranking_url text,source text) RETURNING ${receiptColumns}`,params:[JSON.stringify(candidate.rows),checkedOn,{bind:'verified_database_timestamp_from_CHECK_DB_TIME'}]},
    {name:'READBACK_IN_TRANSACTION',sql:`SELECT ${receiptColumns} FROM ${table} WHERE ${scopeWhere} ORDER BY keyword`,params:values},
    {name:'VERIFY_EXACT',kind:'REQUIRED_APPLICATION_GATE',rule:'Require exactly 25 returned inserts; exact readback digest and timestamp; rollback on any failure. No delete, overwrite, conflict UPDATE or repair by filling partial day.'},
    {name:'COMMIT_ONLY_IF_VERIFIED',sql:'COMMIT',params:[]},
    {name:'POST_COMMIT_READBACK',sql:`SELECT ${receiptColumns} FROM ${table} WHERE ${scopeWhere} ORDER BY keyword`,params:values}
  ];
  result.onFailure='ROLLBACK if transaction open; HOLD; ambiguous COMMIT outcome must be reconciled read-only, never retry blind.'
  return result
}
export function verifyPlannedReadback(candidate,rows,day,expectedCheckedAt){
 const base=verifyReadback(candidate,rows,day)
 if(!base.verified)return {...base,execution_allowed:false}
 if(bangkokDay(expectedCheckedAt)!==day||!uniformReceipt(rows,expectedCheckedAt))return {...base,verified:false,verified_count:0,decision:'HOLD_RECEIPT_TIMESTAMP_MISMATCH',execution_allowed:false}
 return {...base,execution_allowed:false}
}
