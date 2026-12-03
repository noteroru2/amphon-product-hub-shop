import {pathToFileURL} from 'node:url'
export const APPROVED_ENDPOINT = 'https://evidence-media.amphon.co.th/api/private-image'
export const APPROVED_PUBLISHER_ENDPOINT = 'https://evidence-publisher.amphon.co.th'
export function validateBuildEnv(env) {
 const flag=env.VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED ?? 'false'
 const endpoint=env.VITE_EVIDENCE_PRIVATE_MEDIA_API ?? ''
 if (flag !== 'false' && flag !== 'YES_OWNER_ENABLED') throw Error('INVALID_PRIVATE_MEDIA_FLAG')
 if (flag === 'false' && endpoint !== '') throw Error('PRIVATE_MEDIA_OFF_REQUIRES_EMPTY_ENDPOINT')
 if (flag === 'YES_OWNER_ENABLED' && endpoint !== APPROVED_ENDPOINT) throw Error('PRIVATE_MEDIA_ENDPOINT_NOT_APPROVED')
 const publisher=env.VITE_EVIDENCE_PUBLISHER_UI_ENABLED ?? 'false'
 const publisherEndpoint=env.VITE_EVIDENCE_PUBLISHER_API ?? ''
 if (publisher !== 'false' && publisher !== 'YES_OWNER_ENABLED') throw Error('INVALID_PUBLISHER_FLAG')
 if (publisher === 'false' && publisherEndpoint !== '') throw Error('PUBLISHER_OFF_REQUIRES_EMPTY_ENDPOINT')
 if (publisher === 'YES_OWNER_ENABLED' && (flag !== 'YES_OWNER_ENABLED' || publisherEndpoint !== APPROVED_PUBLISHER_ENDPOINT)) throw Error('PUBLISHER_ENDPOINT_NOT_APPROVED')
 const v2=env.VITE_PURCHASE_V2_REVIEW_ENABLED ?? 'false'
 if(v2!=='false'&&v2!=='YES_OWNER_ENABLED')throw Error('INVALID_V2_REVIEW_FLAG')
 if(v2==='YES_OWNER_ENABLED'&&(flag!=='YES_OWNER_ENABLED'||publisher!=='YES_OWNER_ENABLED'||publisherEndpoint!==APPROVED_PUBLISHER_ENDPOINT))throw Error('V2_REQUIRES_PRIVATE_MEDIA_AND_V1_QUEUE')
 return flag
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { console.log('EVIDENCE_HUB_BUILD_GATE_PASS: '+validateBuildEnv(process.env)) }
 catch (error) { console.error(error.message); process.exitCode=1 }
}
