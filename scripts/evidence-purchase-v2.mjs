// Draft-only V2 contract. Inputs MUST be loaded by a trusted server adapter, never accepted from a browser.
// No IO, no publication, no authorization by client assertions. Live adapter/RPC remains a release gate.
import { createHash } from 'node:crypto'
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const HASH=/^[a-f0-9]{64}$/
const PUBLIC_ID=/^[a-f0-9]{32}$/
const BRANDS=['acer','asus','dell','hp','lenovo','apple','other']
const PROVINCES=['อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา','จันทบุรี']
const METHODS=['STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE']
const MAIN='/บริการ/รับซื้อโน๊ตบุ๊ค'
const fail=code=>{throw Error('PURCHASE_V2_'+code)}
function safeText(v,max,required=false){
 if(v==null&&!required)return ''
 if(typeof v!=='string')fail('TEXT')
 const s=v.trim()
 if((required&&s.length<2)||s.length>max||/[\x00-\x1f\x7f<>{}\[\]\\\x60]|https?:|www\.|@|(?:\+66|0[689])[\d .-]{8,13}|\b\d{10,}\b|(?:serial|imei|เลขบัญชี|บัตรประชาชน|เลขเครื่อง|ที่อยู่ลูกค้า)/iu.test(s))fail('PRIVATE_OR_UNSAFE_TEXT')
 return s
}
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
export function proposeTargets({brand,province,method}){
 if(!BRANDS.includes(brand)||!PROVINCES.includes(province)||!METHODS.includes(method))fail('TAXONOMY')
 const out=[MAIN]
 if(brand==='apple')out.push('/บริการ/รับซื้อ-macbook')
 else if(brand!=='other')out.push('/บริการ/รับซื้อ-notebook-'+brand)
 // Shipping origin is not evidence of on-site service. Only verified on-site or store location.
 if((method==='ON_SITE'||method==='CORPORATE_ON_SITE'||method==='STORE')&&['อุบลราชธานี','ขอนแก่น'].includes(province))out.push('/รับซื้อ/รับซื้อโน๊ตบุ๊ค-'+province)
 return out
}
export function buildReviewedPurchaseCard({evidence:e,image:i,review:r,owner:o,stage:s,derivative:d,targets:t},now=new Date()){
 if(!e||!i||!r||!o||!s||!d||!Array.isArray(t))fail('MISSING_PROOF')
 if(!UUID.test(e.id)||!UUID.test(i.id)||i.evidence_id!==e.id||e.kind!=='purchase'||e.status!=='APPROVED'||e.permission_confirmed!==true||e.privacy_reviewed!==true||e.transaction_verified!==true||!instant(e.approved_at)||!instant(e.transaction_verified_at)||!instant(e.updated_at)||!validDate(e.occurred_on)||e.occurred_on>now.toISOString().slice(0,10)||!Number.isSafeInteger(e.quantity)||e.quantity<1||e.quantity>10000||!Number.isFinite(Number(e.transaction_amount))||Number(e.transaction_amount)<=0||typeof e.deal_code!=='string'||e.deal_code.length<3||typeof e.verification_reference!=='string'||e.verification_reference.trim().length<4)fail('NOT_COMPLETED_PURCHASE')
 if(!UUID.test(o.id)||o.active!==true||o.role!=='owner'||e.transaction_verified_by!==o.id||r.reviewed_by!==o.id||!instant(r.reviewed_at)||Date.parse(r.reviewed_at)<Math.max(Date.parse(e.updated_at),Date.parse(e.transaction_verified_at),Date.parse(e.approved_at))||Date.parse(r.reviewed_at)>now.getTime())fail('OWNER_REVIEW')
 if(r.source!=='OWNER_CHECKED_RECEIPT'||r.goods_received!==true||r.payment_confirmed!==true||r.not_voided!==true||r.evidence_id!==e.id||r.evidence_updated_at!==e.updated_at||r.image_id!==i.id||r.image_storage_path!==i.storage_path||i.approved_for_public!==true||r.visual_privacy_review!==true||r.revoked!==false)fail('STALE_OR_INCOMPLETE_REVIEW')
 if(!PUBLIC_ID.test(r.public_id)||!HASH.test(r.derivative_sha256)||!UUID.test(r.stage_operation_id)||s.id!==r.stage_operation_id||s.kind!=='STAGE'||s.state!=='DONE'||s.digest!==r.derivative_sha256||s.consent_at!==e.approved_at||s.key!=='evidence/'+e.id+'/'+i.id+'.webp')fail('STAGE_RECEIPT')
 if(!(d.bytes instanceof Uint8Array)||d.bytes.length<12||d.bytes.length>8*1024*1024||createHash('sha256').update(d.bytes).digest('hex')!==r.derivative_sha256||d.format!=='webp'||d.metadata_stripped!==true||!Number.isInteger(d.width)||!Number.isInteger(d.height)||d.width<1||d.width>1400||d.height<1||d.width*d.height>25000000)fail('DERIVATIVE')
 if(r.category!=='notebook'||!BRANDS.includes(r.brand)||!PROVINCES.includes(r.province)||!METHODS.includes(r.method)||r.method==='STORE'&&r.province!=='อุบลราชธานี')fail('TAXONOMY')
 // Confirm the reviewed public taxonomy matches the source evidence, not an AI guess.
 if(r.source_category!==e.category||r.source_brand!==e.brand||r.source_model!==e.model)fail('SOURCE_TAXONOMY_DRIFT')
 const sourceBrand=String(e.brand??'').trim().toLowerCase()
 const expectedBrand=BRANDS.includes(sourceBrand)?sourceBrand:'other'
 if(r.brand!==expectedBrand||r.brand==='apple'&&!/^macbook\b/i.test(String(e.model??'').trim()))fail('SOURCE_BRAND_OR_MODEL_MISMATCH')
 const proposals=proposeTargets(r)
 // Match only exact allowlisted decoded paths or their canonical URI encoding from the registry.
 // Never decode arbitrary input or let an encoded alias duplicate a target.
 const normalized=t.map(x=>x&&proposals.find(p=>x.page_path===p||x.page_path===encodeURI(p)))
 if(t.length<1||t.length>3||normalized.some(p=>!p)||new Set(normalized).size!==t.length||!normalized.includes(MAIN)||t.some(x=>!x||x.site_id!=='amphon'||x.enabled!==true||x.mapping_status!=='VERIFIED'||x.central_deploy_allowed!==false||!instant(x.reviewed_at)||Date.parse(x.reviewed_at)>now.getTime()))fail('UNREVIEWED_TARGET')
 const title=safeText(r.title,100,true),specs=safeText(r.specs,180,true),condition=safeText(r.condition,120),summary=safeText(r.summary,280,true)
 if(r.brand==='apple'&&!/^(?:apple\s+)?macbook\b/i.test(title))fail('APPLE_TITLE_MISMATCH')
 return {id:r.public_id,category:'notebook',brand:r.brand,month:e.occurred_on.slice(0,7),province:r.province,method:r.method,title,specs,condition,summary,quantity:e.quantity,image:{sha256:r.derivative_sha256,width:d.width,height:d.height},targets:normalized.sort()}
}
