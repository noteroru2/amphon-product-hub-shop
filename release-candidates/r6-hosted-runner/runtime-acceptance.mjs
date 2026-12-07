import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import pg from 'pg'
import {openRankPool} from './pg-rank-transport.mjs'
import {rankTransport, runRankServerDraft} from './rank-writer-server-draft.mjs'

assert.equal(process.version,'v22.23.4')
assert.equal(JSON.parse(readFileSync('node_modules/pg/package.json')).version,'8.23.1')
const db = {host:'127.0.0.1', port:5432, database:'synthetic_rank_lab', ssl:false}
const admin = new pg.Client({...db,user:'postgres',password:'synthetic-only'})
await admin.connect()
const [{version,database}] = (await admin.query("SELECT current_setting('server_version_num') AS version,current_database() AS database")).rows
assert.equal(version,'170006')
assert.equal(database,db.database)
const idleErrors=[]
const pool = openRankPool({...db,user:'lab_rank_writer_login',password:'synthetic-local-rank'}, e=>idleErrors.push(e.code??'socket'))
const transport = rankTransport(pool.acquire)
const table='public.lab_rank_snapshots'
const registration=JSON.parse(readFileSync('rank-project-registration.json'))
const [{day}]=(await admin.query("SELECT ((now() AT TIME ZONE 'Asia/Bangkok')::date)::text AS day")).rows
const evidence={observed_on:day,project:{...registration,status:'active',used:25},report:{
 done:true,pending_update:false,start_date:day,end_date:day,keywords:registration.keywords.map((keyword,i)=>({
 keyword,language:'en',loc_id:9001,status:i===24?'unstable':'ok',
 new_position:i===24?null:{date:day,position:i+1,url:'https://synthetic-rank.example.invalid/synthetic-r6-lab'},
 })),
}}
const checks=[]
const check=async (name, fn)=>{
 try {await fn(); checks.push({name,status:'PASS'})}
 catch(e) {checks.push({name,status:'FAIL',detail:e.message})}
}
const pid=async lease=>(await lease.rows('SELECT pg_backend_pid() AS pid'))[0].pid
const state=async id=>(await admin.query(
 'SELECT state, xact_start IS NULL AS clean, NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype=\'advisory\' AND pid=$1) AS unlocked FROM pg_stat_activity WHERE pid=$1',[id])).rows[0]
const count=async ()=>(await admin.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n
try {
 await check('Real pg connection holds and releases a transaction advisory lock before reuse',async()=>{
  const lease=await transport.open()
  const original=await pid(lease)
  try {
   await lease.command('BEGIN')
   await lease.rows('SELECT pg_advisory_xact_lock($1::bigint)',[602026])
   const blocked=(await admin.query('SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired',[602026])).rows[0].acquired
   assert.equal(blocked,false)
   await lease.command('ROLLBACK')
  }finally{await lease.close()}
  assert.deepEqual(await state(original),{state:'idle',clean:true,unlocked:true})
  const reused=await transport.open()
  try {assert.equal(await pid(reused),original)} finally{await reused.close()}
 })
 await check('Client query deadline evicts the physical pg connection and recovers',async()=>{
  const fast=rankTransport(pool.acquire,{queryTimeoutMs:50})
  const lease=await fast.open()
  const original=await pid(lease)
  await assert.rejects(lease.rows('SELECT pg_sleep(2)'),/Query timed out/)
  await lease.close()
  assert.equal(await state(original),undefined)
  const recovered=await transport.open()
  try {assert.notEqual(await pid(recovered),original)}finally{await recovered.close()}
 })
 await check('Actual COMMIT acknowledgement loss reconciles through a fresh pg session without duplicate writes',async()=>{
  let wrote=0, lostPid
  const instrumented=rankTransport(async options=>{
   const lease=await pool.acquire(options)
   return {...lease,async query(text,params,opts) {
    const result=await lease.query(text,params,opts)
    if(text==='COMMIT') {
      wrote++
      lostPid=(await lease.query('SELECT pg_backend_pid() AS pid',[])).rows[0].pid
      throw Error('Injected response loss after confirmed COMMIT')
    }
    return result
   }}
  })
  assert.equal((await runRankServerDraft(instrumented,evidence)).status,'COMMIT_READBACK_VERIFIED')
  assert.equal(wrote,1)
  assert.equal(await count(),25)
  assert.equal(await state(lostPid),undefined)
  assert.equal((await runRankServerDraft(transport,evidence)).status,'EXACT_REPLAY_NO_WRITE')
  assert.equal(await count(),25)
 })
}finally{
 await pool.end()
 await admin.end()
 const report={status:checks.length===3&&checks.every(x=>x.status==='PASS')?'PASS':'FAIL',node:process.version,driver:'pg@8.23.1',connection:'direct TCP loopback; synthetic only',checks,idleErrors}
 console.log(JSON.stringify(report,null,2))
 if(report.status!=='PASS')process.exitCode=1
}
