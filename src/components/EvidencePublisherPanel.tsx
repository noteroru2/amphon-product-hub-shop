import {useState} from 'react'
import {supabase} from '../lib/supabase'
import type {TradeEvidence, TradeEvidenceImage} from '../lib/tradeEvidence'
import {validatePublicationTargets, type PublicationTarget} from '../lib/evidencePublisherPolicy'

type Receipt = {id:string;site_id:string;page_path:string;status:string}
const APPROVED_PUBLISHER_ENDPOINT='https://evidence-publisher.amphon.co.th'
const workerUrl=import.meta.env.VITE_EVIDENCE_PUBLISHER_API || ''

export function EvidencePublisherPanel({evidence,sites}:{evidence:TradeEvidence;sites:{id:string;origin:string}[]}) {
  const [imageId,setImageId]=useState('')
  const [targets,setTargets]=useState<PublicationTarget[]>([])
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const [receipt,setReceipt]=useState<{claim_kind:string;requests:Receipt[];status:string;media_public:boolean;dispatch?:{request_id:string;dispatch:string}[]}|null>(null)
  const images=(evidence.trade_evidence_images || []).filter((im:TradeEvidenceImage)=>im.approved_for_public)
  function toggle(site_id:string,checked:boolean) {
    setReceipt(null)
    setTargets(previous=>checked?[...previous,{site_id,page_path:'/บริการ/รับซื้อโน๊ตบุ๊ค'}]:previous.filter(x=>x.site_id!==site_id))
  }
  async function submit() {
    setError('');setReceipt(null)
    if(workerUrl!==APPROVED_PUBLISHER_ENDPOINT){setError('Publisher endpoint ไม่ตรงกับที่อนุมัติ');return}
    if(!imageId){setError('เลือกภาพที่ตรวจแล้ว');return}
    let safeTargets:PublicationTarget[]
    try {safeTargets=validatePublicationTargets(targets)}
    catch {setError('กรุณาเลือกเว็บไซต์และกรอกพาธหน้าที่ถูกต้อง เช่น /บริการ/รับซื้อโน๊ตบุ๊ค');return}
    if(!window.confirm('ยืนยันส่งคิวตรวจหลักฐานสำหรับ Draft PR ตามหน้าที่เลือก? ภาพจะยังคงส่วนตัว Sharp จะทำงานหลังอนุมัติ GitHub Actions เท่านั้น'))return
    setWorking(true)
    try {
      if(!supabase)throw Error('ยังไม่เชื่อมต่อ Supabase')
      const {data,error:authError}=await supabase.auth.getSession()
      if(authError||!data.session?.access_token)throw Error('กรุณาเข้าสู่ระบบใหม่')
      const res=await fetch(workerUrl+'/api/stage',{
        method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),headers:{'authorization':'Bearer '+data.session.access_token,
          'content-type':'application/json'},
        body:JSON.stringify({evidence_id:evidence.id,image_id:imageId,targets:safeTargets})
      })
      const body=await res.json()
      if(!res.ok)throw Error('Publisher: HTTP_'+res.status+(['PUBLISHER_DISABLED','FORBIDDEN','UNAUTHORIZED','QUEUE_REVIEW_REQUIRED'].includes(body?.error)?' '+body.error:''))
      if(body?.status!=='QUEUED_PRIVATE_ONLY'||body.media_public!==false||!Array.isArray(body.requests)||body.requests.length!==1||body.site_source_modified!==false||body.draft_pr_created!==false||body.production_deployed!==false)throw Error('Publisher: INVALID_RECEIPT')
      setReceipt(body)
    }catch(err){setError(err instanceof Error?err.message:String(err))}
    finally{setWorking(false)}
  }
  if(evidence.status!=='APPROVED')return null
  return <section className="evidence-share" aria-label="Evidence Publisher">
    <h3>เตรียมหลักฐานส่วนตัวเข้าสู่คิว Draft PR (Owner)</h3>
    <p>ขั้นตอนนี้สร้างคิวจากหลักฐานที่อนุมัติแล้ว แต่ยังไม่แปลงภาพหรือเปิดเผยรูปจริง Sharp จะแปลงเป็น WebP ใน GitHub Actions ที่ต้องได้รับอนุมัติแยกต่างหาก ไม่มีการ Merge หรือ Deploy</p>
    <p>สถานะธุรกรรม: <strong>{evidence.transaction_verified?'เจ้าของยืนยันซื้อ/ขายจริง':'เคสประเมินเท่านั้น ยังไม่ยืนยันซื้อ/ขายจริง'}</strong></p>
    {!evidence.permission_confirmed||!evidence.privacy_reviewed
      ? <p role="alert">ต้องอนุมัติสิทธิ์และตรวจความเป็นส่วนตัวก่อน</p>
      : <>
        <label>ภาพหลักฐานที่ผ่านการตรวจ
          <select value={imageId} onChange={e=>{setImageId(e.target.value);setReceipt(null)}}>
            <option value="">เลือกภาพ</option>
            {images.map((im,i)=><option key={im.id} value={im.id}>ภาพ {i+1}: {im.alt_text||'ไม่ระบุคำอธิบาย'}</option>)}
          </select>
        </label>
        <p>เลือกปลายทางเดียวที่ Owner อนุมัติแล้ว (ไม่ใช่ช่องแหล่งที่มาของลูกค้า)</p>
        {sites.filter(site=>site.id==='amphon').map(site=>{
          const chosen=targets.find(t=>t.site_id===site.id)
          return <div key={site.id} className="evidence-block">
            <label><input type="checkbox" checked={!!chosen} onChange={e=>toggle(site.id,e.target.checked)}/> {site.origin}</label>
            {chosen&&<label>พาธปลายทาง
              <input value={chosen.page_path} readOnly/>
            </label>}
          </div>
        })}
        {error&&<p className="evidence-error" role="alert">{error}</p>}
        {receipt&&<div role="status">
          <p>ส่งคิวตรวจสอบแล้ว (ต้นฉบับยังอยู่ใน Supabase Private Storage) ({receipt.claim_kind}) — ไม่มี URL ภาพสาธารณะ ไม่ได้สร้าง PR หรือเผยแพร่เว็บไซต์</p>
          {receipt.requests.map(r=><p key={r.id}>{r.site_id} {r.page_path} — {r.status} / {receipt.dispatch?.find(d=>d.request_id===r.id)?.dispatch||'PENDING_PROTECTED_WORKFLOW'} · {r.id}</p>)}
        </div>}
        <button className="evidence-approve" disabled={working||!images.length||!targets.length} onClick={()=>void submit()}>
          {working?'กำลังสร้างคิว...':'สร้างคิวตรวจหลักฐาน (ยังไม่แปลง/เผยแพร่รูป)'}
        </button>
      </>}
    <p>ห้ามใส่ URL ของภาพส่วนตัวหรือ Signed URL ลงใน Draft PR ภาพสาธารณะต้องได้รับอนุมัติอีกครั้งแยกต่างหาก</p>
  </section>
}
