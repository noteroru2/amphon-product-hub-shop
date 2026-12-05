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

import {validateBuildEnv,APPROVED_ENDPOINT,APPROVED_PUBLISHER_ENDPOINT} from '../scripts/evidence-hub-build-gate.mjs'
test('Hub defaults remain dark; explicit Publisher activation requires both fixed first-party endpoints',()=>{
 assert.equal(validateBuildEnv({}),'false')
 assert.equal(validateBuildEnv({VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT}),'YES_OWNER_ENABLED')
 assert.equal(validateBuildEnv({VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT,VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PUBLISHER_API:APPROVED_PUBLISHER_ENDPOINT}),'YES_OWNER_ENABLED')
 for (const env of [
 {VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'true'},
 {VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PUBLISHER_API:APPROVED_PUBLISHER_ENDPOINT},
 {VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT,VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PUBLISHER_API:'https://evil.invalid'},
 {VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'true'},
 {VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED'},
 {VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT},
 {VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:'https://evil.invalid/api/private-image'},
 {VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT+'?x=1'},
 {VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED'},
 {VITE_EVIDENCE_PUBLISHER_API:'https://example.invalid'}
 ]) assert.throws(()=>validateBuildEnv(env))
})
test('production deploy workflow checks build settings before build and remains main-only on push',()=>{
 const w=readFileSync(new URL('../.github/workflows/hub-production-deploy.yml',import.meta.url),'utf8')
 assert.ok(w.includes("branches: [main]"))
 assert.ok(w.includes("enable_owner_queue:"))
 assert.ok(w.includes("type: boolean"))
 assert.ok(w.includes("default: false"))
 assert.ok(w.includes("VITE_EVIDENCE_PUBLISHER_UI_ENABLED: 'false'"))
 assert.ok(w.includes("VITE_EVIDENCE_PUBLISHER_API: ''"))
 const gate=w.indexOf('node scripts/evidence-hub-build-gate.mjs')
 const regressions=w.indexOf('node --test tests/evidence-hub-dark-cutover.test.mjs')
 const build=w.indexOf('run: npm run build')
 assert.ok(gate>0 && regressions>gate && build>regressions)
})

test('owner probe uses only fixed first-party media ingress, both purposes and no fallback',()=>{
 const probe=source.slice(source.indexOf('export async function testPrivateEvidenceMedia'),source.indexOf('export function releaseTradeEvidenceImageUrls'))
 assert.ok(probe.includes("proxyUrl:'https://evidence-media.amphon.co.th/api/private-image'"))
 assert.ok(probe.includes("['PREVIEW','EXPORT'] as const"))
 assert.ok(probe.includes('await client().auth.getSession()'))
 assert.ok(probe.includes('await loadPrivateEvidenceImage'))
 assert.ok(probe.includes('if(!blob.size)'))
 assert.doesNotMatch(probe,/legacy|createSignedUrl|createObjectURL|console\.|anchor\.click|localStorage/)
 assert.ok(ui.includes("isOwner && current?.status === 'APPROVED' && current.permission_confirmed && current.privacy_reviewed && image.approved_for_public && <button"))
 assert.ok(ui.includes("testPrivateEvidenceMedia(image),'Private Media: PREVIEW PASS / EXPORT PASS"))
})
test('P9 keeps private media pinned; queue UI is dark unless explicitly dispatched',()=>{
 const w=readFileSync(new URL('../.github/workflows/hub-production-deploy.yml',import.meta.url),'utf8')
 assert.ok(w.includes("if: github.ref == 'refs/heads/main'"))
 assert.ok(w.includes("VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED: 'YES_OWNER_ENABLED'"))
 assert.ok(w.includes('VITE_EVIDENCE_PRIVATE_MEDIA_API: '+APPROVED_ENDPOINT))
 assert.ok(w.includes("enable_owner_queue:"))
 assert.ok(w.includes("type: boolean"))
 assert.ok(w.includes("default: false"))
 assert.ok(w.includes("VITE_EVIDENCE_PUBLISHER_UI_ENABLED: 'false'"))
 assert.ok(w.includes("VITE_EVIDENCE_PUBLISHER_API: ''"))
 assert.ok(w.includes('node --test tests/evidence-hub-dark-cutover.test.mjs'))
})

test('App forwards active owner role to evidence center; admin stays non-owner',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8')
 const mounts=app.match(/<TradeEvidenceCenter\b[^>]*\/>/g)||[]
 assert.equal(mounts.length,1)
 assert.match(mounts[0],/isOwner=\{profile\.active === true && profile\.role === 'owner'\}/)
 assert.match(app,/tab === "trade-evidence" && profile && \["owner", "admin"\]\.includes\(profile\.role\)/)
 for (const profile of [{active:true,role:'owner'},{active:false,role:'owner'},{active:true,role:'admin'},{active:true,role:'sales'}]) {
  assert.equal(profile.active === true && profile.role === 'owner',profile.active===true&&profile.role==='owner')
 }
})

test('first Publisher release restricts selection to reviewed amphon page and refuses token redirects',()=>{
 const panel=readFileSync(new URL('../src/components/EvidencePublisherPanel.tsx',import.meta.url),'utf8')
 assert.ok(panel.includes("site.id==='amphon'"))
 assert.ok(panel.includes("page_path:'/บริการ/รับซื้อโน๊ตบุ๊ค'"))
 assert.ok(panel.includes("redirect:'error'"))
 assert.ok(panel.includes("cache:'no-store'"))
 assert.ok(panel.includes("workerUrl!==APPROVED_PUBLISHER_ENDPOINT"))
 assert.doesNotMatch(panel,/console\.|localStorage|workflow.*dispatches/)
})

test('P2 review pins exact verified production SHA and rejects historical SHA',()=>{
 assert.ok(ui.includes("p_expected_sha:'e570dbe08c04131c251ff0ab5841540fc2dc4ff8'"))
 assert.ok(!ui.includes("p_expected_sha:'1df9f78a50a92e032fb0e6a675759e980c015266'"))
 assert.ok(!ui.includes("p_expected_sha:'ee6a8d6304d4cd06674236858924bcf5825e0b26'"))
})


test('P2 V2 review is independent of Publisher and requires private media',()=>{
 const w=readFileSync(new URL('../.github/workflows/hub-production-deploy.yml',import.meta.url),'utf8')
 const v2=readFileSync(new URL('../src/components/PurchaseV2OwnerReview.tsx',import.meta.url),'utf8')
 assert.ok(w.includes('enable_purchase_v2_review:'))
 assert.ok(w.includes("needs.release_guard.outputs.deploy_allowed == 'true'"))
 assert.ok(w.includes('V2-related release requires explicit manual dispatch'))
 assert.ok(w.includes("VITE_PURCHASE_V2_REVIEW_ENABLED: ${{ github.event_name == 'workflow_dispatch' && inputs.enable_purchase_v2_review && 'YES_OWNER_ENABLED' || 'false' }}"))
 assert.ok(!w.includes("inputs.enable_owner_queue && inputs.enable_purchase_v2_review"))
 assert.match(ui,/isOwner && import\.meta\.env\.VITE_EVIDENCE_PUBLISHER_UI_ENABLED!=='YES_OWNER_ENABLED' && current\?\.status === 'APPROVED'/)
 assert.ok(ui.includes("isOwner && import.meta.env.VITE_PURCHASE_V2_REVIEW_ENABLED==='YES_OWNER_ENABLED'"))
 assert.ok(ui.includes("current.kind==='purchase' && current.category==='notebook'"))
 assert.ok(v2.includes("if(size>1048576)"))
 assert.ok(v2.includes("https://evidence-review.amphon.co.th/api/v2/owner-review"))
 assert.ok(v2.includes("v.public_release!==false"))
 assert.throws(()=>validateBuildEnv({VITE_PURCHASE_V2_REVIEW_ENABLED:'YES_OWNER_ENABLED'}))
 assert.throws(()=>validateBuildEnv({VITE_PURCHASE_V2_REVIEW_ENABLED:'true'}))
 const privateV2={VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT,VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'false',VITE_EVIDENCE_PUBLISHER_API:'',VITE_PURCHASE_V2_REVIEW_ENABLED:'YES_OWNER_ENABLED'}
 assert.equal(validateBuildEnv(privateV2),'YES_OWNER_ENABLED')
 assert.throws(()=>validateBuildEnv({...privateV2,VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'false',VITE_EVIDENCE_PRIVATE_MEDIA_API:''}))
 assert.throws(()=>validateBuildEnv({...privateV2,VITE_EVIDENCE_PRIVATE_MEDIA_API:'https://evil.invalid/api/private-image'}))
 assert.throws(()=>validateBuildEnv({...privateV2,VITE_EVIDENCE_PUBLISHER_API:APPROVED_PUBLISHER_ENDPOINT}))
 assert.throws(()=>validateBuildEnv({...privateV2,VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED'}))
 assert.equal(validateBuildEnv({VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PRIVATE_MEDIA_API:APPROVED_ENDPOINT,VITE_EVIDENCE_PUBLISHER_UI_ENABLED:'YES_OWNER_ENABLED',VITE_EVIDENCE_PUBLISHER_API:APPROVED_PUBLISHER_ENDPOINT,VITE_PURCHASE_V2_REVIEW_ENABLED:'YES_OWNER_ENABLED'}),'YES_OWNER_ENABLED')
})

import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('P2 Hub cannot deploy from push or manual dispatch with Publisher enabled or V2 disabled',()=>{
 const w=readFileSync(new URL('../.github/workflows/hub-production-deploy.yml',import.meta.url),'utf8')
 const guard=w.slice(w.indexOf('  release_guard:'),w.indexOf('\n  deploy:'))
 const shell=guard.split('        run: |\n')[1].split('\n').map(line=>line.replace(/^          /,'')).join('\n')
 const dir=mkdtempSync(join(tmpdir(),'hub-release-guard-'))
 try{
  for(const [i,event,v1,v2,expected] of [[0,'push','','','false'],[1,'push','true','true','false'],[2,'workflow_dispatch','false','false',null],[3,'workflow_dispatch','true','false',null],[4,'workflow_dispatch','false','true','true'],[5,'workflow_dispatch','true','true',null],[6,'pull_request','true','true',null],[7,'workflow_dispatch','','true',null],[8,'workflow_dispatch','false','',null],[9,'workflow_dispatch','FALSE','true',null]]){
   const output=join(dir,String(i))
   const r=spawnSync('bash',['-c',shell],{env:{...process.env,EVENT:event,ENABLE_V1:v1,ENABLE_V2:v2,GITHUB_OUTPUT:output},encoding:'utf8'})
   if(expected===null)assert.notEqual(r.status,0)
   else{assert.equal(r.status,0,r.stderr);assert.equal(readFileSync(output,'utf8').trim(),'deploy_allowed='+expected)}
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
})
