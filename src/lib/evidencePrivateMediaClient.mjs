export async function loadPrivateEvidenceImage({baseUrl,publishableKey,accessToken,imageId,purpose,proxyUrl='',fetchImpl=fetch}) {
 // Explicit opt-in only. Keep the legacy route until a separately approved,
 // coordinated Worker + Hub release. Never silently downgrade a configured proxy.
 const endpoint=proxyUrl?new URL(proxyUrl):new URL('/functions/v1/evidence-private-media',baseUrl)
 if(endpoint.protocol!=='https:'&&!['127.0.0.1','localhost'].includes(endpoint.hostname))throw Error('PRIVATE_MEDIA_CONFIGURATION_REQUIRED')
 if(proxyUrl&&(endpoint.pathname!=='/api/private-image'||endpoint.search||endpoint.hash||
    endpoint.username||endpoint.password))throw Error('PRIVATE_MEDIA_CONFIGURATION_REQUIRED')
 if(!accessToken)throw Error('PRIVATE_MEDIA_AUTH_REQUIRED')
 const response=await fetchImpl(endpoint,{method:'POST',headers:{apikey:publishableKey,
  authorization:'Bearer '+accessToken,'content-type':'application/json'},body:JSON.stringify({image_id:imageId,purpose}),
  cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60000)})
 if(!response.ok){
  const stage=response.headers.get('x-amphon-media-stage')||''
  const allowed=['REQUEST_DECODE','AUTH_BODY','AUTH_REQUEST','RPC_REQUEST','RPC_HTTP','RPC_RESPONSE','RPC_PATH','STORAGE_REQUEST','STORAGE_RESPONSE','STORAGE_BODY','RECHECK']
  throw Error('PRIVATE_MEDIA_ACCESS_DENIED:HTTP_'+response.status+(allowed.includes(stage)?'_'+stage:''))
 }
 if(!/^image\/(jpeg|png|webp)(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error('PRIVATE_MEDIA_ACCESS_DENIED:INVALID_IMAGE_TYPE')
 const blob=await response.blob()
 if(blob.size>8*1024*1024)throw Error('PRIVATE_MEDIA_SIZE_INVALID')
 return blob
}
