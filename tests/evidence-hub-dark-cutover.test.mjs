import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../src/lib/tradeEvidence.ts',import.meta.url),'utf8')
const ui=readFileSync(new URL('../src/components/TradeEvidenceCenter.tsx',import.meta.url),'utf8')
test('Hub default preserves old evidence preview until explicit owner private-media cutover',()=>{
 assert.match(source,/VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED!=='YES_OWNER_ENABLED'/)
 assert.match(source,/return legacyGetTradeEvidenceImageUrls/)
 assert.match(source,/return legacyDownloadReviewedEvidenceImage/)
 assert.match(source,/PRIVATE_MEDIA_CONFIGURATION_REQUIRED/)
})
test('Publisher panel is default hidden unless owner and explicit UI/Worker URL are present',()=>{
 assert.match(ui,/isOwner && import\.meta\.env\.VITE_EVIDENCE_PUBLISHER_UI_ENABLED==='YES_OWNER_ENABLED'/)
 assert.match(ui,/import\.meta\.env\.VITE_EVIDENCE_PUBLISHER_API &&/)
})
test('when private-image cutover is active, new code uses Blob URLs and clears them on revoke/hidden',()=>{
 assert.match(source,/return loadPrivateEvidenceImage/)
 assert.match(source,/URL\.revokeObjectURL/)
 assert.match(ui,/visibilitychange/)
 assert.match(ui,/releaseTradeEvidenceImageUrls/)
})
