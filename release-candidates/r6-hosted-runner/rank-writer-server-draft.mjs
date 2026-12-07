import { planDailyTransaction, verifyPlannedReadback } from './transaction-plan.mjs'
import { preflight } from './rank-import-recovery.mjs'

const table='public.lab_rank_snapshots'

const loginRole = 'lab_rank_writer_login'
const writerRole = 'lab_rank_writer'
const cleanupHold = () => ({status:'HOLD_CONNECTION_CLEANUP_FAILED', retries:0})

async function finish(session, rollback) {
  if (!session) return
  let discard = false
  if (rollback) {
    try { await session.command('ROLLBACK') }
    catch { discard = true }
  }
  await session.close({discard})
}

async function assertRestricted(session) {
  await session.command("SET LOCAL idle_in_transaction_session_timeout = '12s'")
  await session.command("SET LOCAL statement_timeout = '8s'")
  await session.command("SET LOCAL lock_timeout = '5s'")
  await session.command('SET LOCAL ROLE lab_rank_writer')
  const [role] = await session.rows(
    "SELECT session_user = $2 AND current_user = $3 AND login.rolcanlogin AND NOT writer.rolcanlogin"+
    " AND NOT (login.rolsuper OR login.rolbypassrls OR login.rolcreaterole OR login.rolcreatedb OR login.rolreplication OR login.rolinherit)"+
    " AND NOT (writer.rolsuper OR writer.rolbypassrls OR writer.rolcreaterole OR writer.rolcreatedb OR writer.rolreplication OR writer.rolinherit)"+
    " AND EXISTS (SELECT 1 FROM pg_auth_members WHERE member=login.oid AND roleid=writer.oid)"+
    " AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=writer.oid OR"+
    " (member=login.oid AND (roleid<>writer.oid OR admin_option OR inherit_option OR NOT set_option)))"+
    " AND ledger.relrowsecurity AND ledger.relowner NOT IN (login.oid,writer.oid)"+
    " AND has_table_privilege(current_user,$1::text,'SELECT') AND has_table_privilege(current_user,$1::text,'INSERT')"+
    " AND NOT has_table_privilege(current_user,$1::text,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')"+
    " AND NOT has_any_column_privilege(current_user,$1::text,'UPDATE,REFERENCES')"+
    " AND NOT has_table_privilege(session_user,$1::text,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')"+
    " AND NOT has_any_column_privilege(session_user,$1::text,'SELECT,INSERT,UPDATE,REFERENCES') AS restricted"+
    " FROM pg_roles login CROSS JOIN pg_roles writer CROSS JOIN pg_class ledger"+
    " WHERE login.rolname=session_user AND writer.rolname=current_user AND ledger.oid=$1::regclass",
    [table, loginRole, writerRole])
  if (role?.restricted !== true) throw Error('Rank writer ACL not established')
}

function bounded(operation, milliseconds, label) {
  const controller = new AbortController()
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Error(label + ' timed out'))
      controller.abort()
    }, milliseconds)
  })
  const completion = Promise.resolve().then(() => operation(controller.signal))
  return Promise.race([completion, deadline]).finally(() => clearTimeout(timer))
}

// acquire({signal}) leases an exclusive client from the dedicated login pool.
// query(sql, params, {signal}) uses parameter binding. release() is synchronous
// and only publishes an idle client on success. discard({signal}) permanently
// evicts and terminates the session; failures quarantine this transport instance.
export function rankTransport(acquire, {
  acquireTimeoutMs = 5000, queryTimeoutMs = 10000, discardTimeoutMs = 3000,
} = {}) {
  for (const timeout of [acquireTimeoutMs, queryTimeoutMs, discardTimeoutMs]) {
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) throw Error('Invalid transport timeout')
  }
  let quarantined = false
  async function discardClient(client) {
    try {
      await bounded(signal => client.discard({signal}), discardTimeoutMs, 'Discard')
    } catch {
      quarantined = true
      throw Error('Rank transport quarantined after discard failure')
    }
  }
  return {async open() {
    if (quarantined) throw Error('Rank transport quarantined')
    const client = await bounded(async signal => {
      const acquired = await acquire({signal})
      if (signal.aborted || quarantined) {
        await discardClient(acquired)
        throw Error('Rank connection no longer eligible for checkout')
      }
      return acquired
    }, acquireTimeoutMs, 'Acquire')
    let tainted = false
    let closed = false
    const query = async (sql, params) => {
      if (closed || tainted || quarantined) throw Error('Rank connection unavailable')
      return bounded(signal => {
        signal.addEventListener('abort', () => { tainted = true }, {once:true})
        return client.query(sql, params, {signal})
      }, queryTimeoutMs, 'Query')
    }
    return {
      rows: async (sql, params = []) => {
        const result = await query(sql, params)
        if (!Array.isArray(result?.rows)) throw Error('Missing driver readback')
        return result.rows
      },
      command: sql => query(sql, []),
      async close({discard = false} = {}) {
        if (closed) return
        closed = true
        if (discard || tainted || quarantined) {
          await discardClient(client)
          return
        }
        try { client.release() }
        catch { await discardClient(client) }
      },
    }
  }}
}

// Server-only draft. The host must inject a trusted, least-privilege pool.
// No DSN, network, endpoint, scheduler, or concrete driver is configured here.
export async function runRankServerDraft(transport, evidence) {
  const c=preflight(evidence)
  const day=evidence.observed_on
  const draft=planDailyTransaction(c,[],day)
  if(!draft.steps.length) return {status:'HOLD_INVALID_CANDIDATE'}
  const steps=Object.fromEntries(draft.steps.map(step=>[step.name,step]))
  let session
  let stamp, commitIssued=false
  const result=(status,extra={})=>({status,...extra})
  const execute=(s,n,params)=>s.rows(steps[n].sql,params??steps[n].params)
  const confirm=async()=>{
    let fresh
    let outcome
    try {
      fresh=await transport.open()
      await fresh.command('BEGIN READ ONLY')
      await assertRestricted(fresh)
      // Wait for the original transaction to settle before interpreting absence.
      await execute(fresh,'LOCK_SCOPE')
      const rows=await execute(fresh,'POST_COMMIT_READBACK')
      if(rows.length===0)outcome=result('HOLD_COMMIT_NOT_OBSERVED',{retries:0})
      else {
        const exact=verifyPlannedReadback(c,rows,day,stamp)
        outcome=result(exact.verified?'COMMIT_READBACK_VERIFIED':'HOLD_COMMIT_READBACK_MISMATCH',{rows:rows.length,retries:0})
      }
    } catch { outcome=result('HOLD_COMMIT_OUTCOME_UNKNOWN',{retries:0}) }
    try { await finish(fresh,true) }
    catch { return {...cleanupHold(), reconciliation:outcome.status} }
    return outcome
  }
  try {
    session=await transport.open()
    await session.command(steps.BEGIN.sql)
    await assertRestricted(session)
    // Serialize observations across dates as well as the planner's exact day scope.
    await session.rows("SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))",
      [JSON.stringify(steps.READ_SCOPE_IN_TRANSACTION.params.slice(0,5))])
    await execute(session,'LOCK_SCOPE')
    const [clock]=await execute(session,'CHECK_DB_TIME')
    if(clock?.checked_on!==day)return result('HOLD_BANGKOK_DAY_MISMATCH')
    stamp=clock.observed_now
    const same=await execute(session,'READ_SCOPE_IN_TRANSACTION')
    const decision=planDailyTransaction(c,same,day).decision
    if(decision!=='DRAFT_INSERT_ALL_25_OR_NONE')return result(decision)

    const history=await session.rows(
      'SELECT DISTINCT ON (keyword) keyword, to_char(serp_date, \'YYYY-MM-DD\') AS serp_date, status, position, ranking_url FROM '+table+
      ' WHERE site_id=$1 AND provider_project_id=$2 AND location_id=$3 AND language_code=$4 AND device=$5 AND checked_on<$6::date AND serp_date IS NOT NULL'+
      ' ORDER BY keyword, serp_date DESC, checked_on DESC',
      steps.READ_SCOPE_IN_TRANSACTION.params)
    const prior=new Map(history.map(row=>[row.keyword,row]))
    let advanced=0
    for(const row of c.rows){
      if(!row.serp_date)continue
      const prev=prior.get(row.keyword)
      if(!prev || row.serp_date>prev.serp_date){advanced++;continue}
      if(row.serp_date<prev.serp_date)return result('HOLD_SERP_DATE_REGRESSION')
      if(['status','position','ranking_url'].some(key=>row[key]!==prev[key]))
        return result('HOLD_SAME_SERP_DATE_CONFLICT')
    }
    if(!advanced)return result('REPEATED_SERP_NO_WRITE')

    const inserted=await execute(session,'INSERT_25',[JSON.stringify(c.rows),day,stamp])
    const stored=await execute(session,'READBACK_IN_TRANSACTION')
    if(![inserted,stored].every(rows=>verifyPlannedReadback(c,rows,day,stamp).verified))
      return result('HOLD_READBACK_MISMATCH')
    commitIssued=true
    await session.command(steps.COMMIT_ONLY_IF_VERIFIED.sql)
  } catch {
    if (!commitIssued) return result('HOLD_TRANSACTION_ABORTED')
    const uncertain = session
    session = undefined
    try { await uncertain.close({discard:true}) }
    catch { return {...cleanupHold(), reconciliation:'HOLD_COMMIT_OUTCOME_UNKNOWN'} }
    return await confirm()
  } finally {
    if (session && !commitIssued) {
      try { await finish(session,true) }
      catch { return cleanupHold() }
    }
  }
  try { await finish(session,false) }
  catch { return {...cleanupHold(), reconciliation:'COMMIT_ACKNOWLEDGED'} }
  return await confirm()
}
