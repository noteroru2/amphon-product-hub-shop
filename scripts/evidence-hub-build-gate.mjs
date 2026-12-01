import {pathToFileURL} from 'node:url'
export const APPROVED_ENDPOINT = 'https://evidence-media.amphon.co.th/api/private-image'
export function validateBuildEnv(env) {
 const flag=env.VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED ?? 'false'
 const endpoint=env.VITE_EVIDENCE_PRIVATE_MEDIA_API ?? ''
 if (flag !== 'false' && flag !== 'YES_OWNER_ENABLED') throw Error('INVALID_PRIVATE_MEDIA_FLAG')
 if (flag === 'false' && endpoint !== '') throw Error('PRIVATE_MEDIA_OFF_REQUIRES_EMPTY_ENDPOINT')
 if (flag === 'YES_OWNER_ENABLED' && endpoint !== APPROVED_ENDPOINT) throw Error('PRIVATE_MEDIA_ENDPOINT_NOT_APPROVED')
 if ((env.VITE_EVIDENCE_PUBLISHER_UI_ENABLED ?? 'false') !== 'false' || (env.VITE_EVIDENCE_PUBLISHER_API ?? '') !== '') throw Error('PUBLISHER_MUST_REMAIN_OFF_P6')
 return flag
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { console.log('EVIDENCE_HUB_BUILD_GATE_PASS: '+validateBuildEnv(process.env)) }
 catch (error) { console.error(error.message); process.exitCode=1 }
}
