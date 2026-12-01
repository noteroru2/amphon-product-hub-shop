/**
 * Fail-closed Cloudflare ingress (unroutable dark deployment until owner activation) for private Evidence photos.
 *
 * This avoids a browser POST to the Supabase Edge Functions dispatcher. It
 * delegates the same live user+RLS checks and private authenticated Storage GET
 * to the existing audited handler. No service-role key, R2 credential, public
 * image GET, signed URL, queue/PR write, or Publisher activation is permitted.
 */
import {createPrivateMediaHandler} from '../../supabase/functions/_shared/evidence-private-media.mjs'

const reply=(body,status)=>new Response(body,{status,headers:{
  'cache-control':'private, no-store, max-age=0',
  'pragma':'no-cache','x-content-type-options':'nosniff'
}})

function configured(env) {
  if(!env||typeof env.SUPABASE_URL!=='string'||
     typeof env.SUPABASE_PUBLISHABLE_KEY!=='string'||
     typeof env.EVIDENCE_MEDIA_ORIGIN!=='string')return false
  let project,origin
  try {project=new URL(env.SUPABASE_URL);origin=new URL(env.EVIDENCE_MEDIA_ORIGIN)}
  catch {return false}
  return project.protocol==='https:' &&
    /^[a-z0-9-]+[.]supabase[.]co$/.test(project.hostname) &&
    project.username==='' && project.password==='' &&
    project.pathname==='/' && project.search==='' && project.hash==='' &&
    origin.protocol==='https:' && origin.username==='' && origin.password==='' &&
    origin.pathname==='/' && origin.search==='' && origin.hash==='' &&
    origin.origin===env.EVIDENCE_MEDIA_ORIGIN &&
    env.SUPABASE_PUBLISHABLE_KEY.length>=16
}

/** Injectable fetch only for offline synthetic QA. No server-side secrets. */
export function privateMediaWorker(env,{fetchImpl=(input,init)=>globalThis.fetch(input,init),inputTimeoutMs=5000,upstreamTimeoutMs=15000}={}) {
  // Fail closed even when a Cloudflare route or configuration is changed by mistake.
  if(env?.EVIDENCE_PRIVATE_MEDIA_ENABLED!=='YES_OWNER_ENABLED')return async()=>reply('PRIVATE_MEDIA_DISABLED',503)
  if(!configured(env))return async()=>reply('NOT_CONFIGURED',503)
  const handler=createPrivateMediaHandler({
    url:env.SUPABASE_URL,key:env.SUPABASE_PUBLISHABLE_KEY,
    allowedOrigin:env.EVIDENCE_MEDIA_ORIGIN,fetchImpl,
    inputTimeoutMs,upstreamTimeoutMs
  })
  return async request=>{
    const requestUrl=new URL(request.url)
    if(requestUrl.pathname!=='/api/private-image'||requestUrl.search!=='')
      return reply('NOT_FOUND',404)
    return handler(request)
  }
}

export default {
  async fetch(request,env) {
    return privateMediaWorker(env)(request)
  }
}
