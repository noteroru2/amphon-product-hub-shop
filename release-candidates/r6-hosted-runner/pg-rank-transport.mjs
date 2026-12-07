import {setTimeout as wait} from 'node:timers/promises'
import pg from 'pg'

export function openRankPool(connection, onIdleError) {
  const pool = new pg.Pool({
    ...connection,
    max: 2,
    connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 10000,
    statement_timeout: 8000,
    lock_timeout: 5000,
    idle_in_transaction_session_timeout: 12000,
    application_name: 'synthetic-r6-rank-writer',
  })
  pool.on('error', onIdleError)
  return {
    async acquire() {
      const client = await pool.connect()
      let pid
      try {
        const result = await client.query('SELECT pg_backend_pid() AS pid')
        pid = result.rows[0].pid
      } catch (error) {
        client.release(true)
        throw error
      }
      return {
        query: (text, values) => client.query({text, values}),
        release: () => client.release(),
        // pg-pool emits remove only after client.end completes.
        async discard({signal}) {
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              pool.off('remove', onRemove)
              signal.removeEventListener('abort', onAbort)
            }
            const onRemove = removed => {
              if (removed === client) {
                cleanup()
                resolve()
              }
            }
            const onAbort = () => {
              cleanup()
              reject(Error('pg pool removal deadline'))
            }
            pool.on('remove', onRemove)
            signal.addEventListener('abort', onAbort, {once:true})
            try { client.release(true) }
            catch (error) { cleanup(); reject(error) }
          })
          // Socket eviction is not a PostgreSQL acknowledgement that an active
          // statement and its transaction have already ended.
          const observer = await pool.connect()
          try {
            for (;;) {
              signal.throwIfAborted()
              const result = await observer.query({
                text: 'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = $1) AS present',
                values: [pid],
                query_timeout: 500,
              })
              if (!result.rows[0].present) return
              await wait(50, undefined, {signal})
            }
          } finally {
            observer.release(true)
          }
        },
      }
    },
    end: () => pool.end(),
  }
}
