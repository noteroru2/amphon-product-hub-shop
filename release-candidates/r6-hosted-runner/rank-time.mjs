// ISO timestamp normalization for a PostgreSQL microsecond-precision receipt.
// Reject invalid calendar dates and precision greater than the database contract.
export function instantMicros(value) {
  if(typeof value!=='string') return null
  const m=/^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  if(!m) return null
  const day=Date.parse(m[1]+'T00:00:00Z')
  if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==m[1])return null
  const ms=Date.parse(m[1]+'T'+m[2]+m[4])
  if(!Number.isFinite(ms)) return null
  return BigInt(ms)*1000n+BigInt((m[3]??'').padEnd(6,'0'))
}
export function bangkokDay(value) {
  const instant=instantMicros(value)
  if(instant===null)return null
  const shifted=instant+25200000000n
  // Floor rather than truncate for negative epoch timestamps.
  const ms=shifted>=0n?shifted/1000n:(shifted-999n)/1000n
  const d=new Date(Number(ms))
  return Number.isFinite(d.valueOf())?d.toISOString().slice(0,10):null
}
export function uniformReceipt(rows,expected) {
  if(!Array.isArray(rows)||rows.length!==25)return false
  const reference=instantMicros(expected)
  return reference!==null&&rows.every(r=>instantMicros(r?.checked_at)===reference)
}
