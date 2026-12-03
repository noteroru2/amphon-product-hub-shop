import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
const endpoint='https://evidence-review.amphon.co.th/api/v2/owner-review'
const hash=/^[a-f0-9]{64}$/
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const checks=['ได้รับสินค้าจริง','ชำระเงินเรียบร้อย','ธุรกรรมไม่ถูกยกเลิก','ตรวจภาพ WebP แล้ว ไม่มีข้อมูลส่วนตัวที่ไม่ได้รับอนุญาต']
export function PurchaseV2OwnerReview({evidenceId}:{evidenceId:string}){
 const [url,setUrl]=useState(''),[digest,setDigest]=useState(''),[ticket,setTicket]=useState(''),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [flags,setFlags]=useState([false,false,false,false])
 const [fields,setFields]=useState({brand:'',province:'',method:'',title:'',specs:'',condition:'',summary:''})
 const held=useRef(''), generation=useRef(0), inflight=useRef<AbortController|null>(null),expiry=useRef<ReturnType<typeof setTimeout>|null>(null)
 function clear(){generation.current++;inflight.current?.abort();if(expiry.current)clearTimeout(expiry.current);if(held.current)URL.revokeObjectURL(held.current);held.current='';setUrl('');setDigest('');setTicket('');setLoaded(false);setFlags([false,false,false,false]);setBusy(false)}
 useEffect(()=>{const hide=()=>{if(document.hidden)clear()};document.addEventListener('visibilitychange',hide);const sub=supabase?.auth.onAuthStateChange(()=>clear()).data.subscription;return()=>{document.removeEventListener('visibilitychange',hide);sub?.unsubscribe();generation.current++;inflight.current?.abort();if(expiry.current)clearTimeout(expiry.current);if(held.current)URL.revokeObjectURL(held.current)}},[evidenceId])
 async function call(action:string,body:Record<string,unknown>,signal:AbortSignal){
  const session=(await supabase?.auth.getSession())?.data.session
  if(!session||!uuid.test(evidenceId)||document.hidden)throw Error('DENIED')
  const r=await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+session.access_token,'content-type':'application/json'},body:JSON.stringify({action,evidence_id:evidenceId,...body}),cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})
  if(!r.ok)throw Error('DENIED');return r
 }
 async function preview(){
  clear();const g=generation.current;const ctrl=new AbortController();inflight.current=ctrl;setBusy(true);setMessage('')
  try{
   const r=await call('preview',{},ctrl.signal)
   const sha=r.headers.get('x-amphon-derivative-sha256')||'',receipt=r.headers.get('x-amphon-review-ticket')||''
   if(!hash.test(sha)||!/^[A-Za-z0-9_-]{43}$/.test(receipt)||r.headers.get('content-type')!=='image/webp')throw Error('DENIED')
   const reader=r.body?.getReader();if(!reader)throw Error('DENIED')
   const chunks:Uint8Array<ArrayBuffer>[]=[];let size=0
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1048576)throw Error('DENIED');chunks.push(new Uint8Array(value))}}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
   if(size<12)throw Error('DENIED')
   const blob=new Blob(chunks,{type:'image/webp'})
   const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('')
   if(actual!==sha)throw Error('DENIED')
   if(g!==generation.current||document.hidden)return
   held.current=URL.createObjectURL(blob);setUrl(held.current);setDigest(sha);setTicket(receipt);expiry.current=setTimeout(clear,120000)
  }catch{if(g===generation.current)setMessage('ไม่สามารถตรวจภาพส่วนตัวได้ กรุณาโหลดใหม่')}finally{if(g===generation.current)setBusy(false)}
 }
 async function approve(){
  if(!loaded||!ticket||!flags.every(Boolean)||busy||document.hidden)return
  if(!window.confirm('ยืนยันผลตรวจภาพและข้อมูลเท่านั้น ไม่เผยแพร่เว็บไซต์?'))return
  const g=generation.current,ctrl=new AbortController();inflight.current=ctrl;setBusy(true)
  try{const r=await call('approve',{ticket,digest,fields,attestations:flags},ctrl.signal);const v=await r.json();if(v.status!=='REVIEWED_PRIVATE_ONLY'||v.media_public!==false||v.public_release!==false||v.production_deployed!==false)throw Error('DENIED');if(g===generation.current){clear();setMessage('บันทึกผลตรวจ V2 แล้ว — ยังไม่เผยแพร่')}}catch{if(g===generation.current){clear();setMessage('บันทึกไม่สำเร็จหรือผลตรวจหมดอายุ กรุณาโหลดภาพใหม่')}}finally{if(g===generation.current)setBusy(false)}
 }
 return <section className="evidence-share"><h3>ตรวจภาพรับซื้อจริง V2 (Owner)</h3><p>ภาพ WebP ส่วนตัว — ยังไม่เผยแพร่เว็บไซต์</p><button type="button" disabled={busy} onClick={()=>void preview()}>โหลดภาพ WebP ที่แปลงแล้ว</button>{url&&<><img src={url} alt="ภาพ WebP สำหรับตรวจความเป็นส่วนตัว" onLoad={()=>setLoaded(true)} onError={()=>clear()} style={{maxWidth:'100%',maxHeight:480,objectFit:'contain'}}/><p>SHA-256: {digest}</p>{checks.map((label,i)=><label key={label}><input type="checkbox" disabled={!loaded||busy} checked={flags[i]} onChange={e=>setFlags(old=>old.map((v,j)=>i===j?e.target.checked:v))}/>{label}</label>)}{(['brand','province','method'] as const).map(k=><label key={k}>{({brand:'แบรนด์',province:'จังหวัด',method:'วิธีรับซื้อ'})[k]}<select disabled={busy} value={fields[k]} onChange={e=>setFields(old=>({...old,[k]:e.target.value}))}><option value="">เลือก</option>{({brand:['acer','asus','dell','hp','lenovo','apple','other'],province:['อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา','จันทบุรี'],method:['STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE']})[k].map(v=><option key={v}>{v}</option>)}</select></label>)}{(['title','specs','condition','summary'] as const).map(k=><label key={k}>{({title:'ชื่อสินค้า',specs:'สเปก',condition:'สภาพ',summary:'สรุปการรับซื้อ'})[k]}<input disabled={busy} maxLength={({title:100,specs:180,condition:120,summary:280})[k]} value={fields[k]} onChange={e=>setFields(old=>({...old,[k]:e.target.value}))}/></label>)}<button type="button" disabled={busy||!loaded||!flags.every(Boolean)||!fields.brand||!fields.province||!fields.method||[fields.title,fields.specs,fields.summary].some(v=>v.trim().length<2)} onClick={()=>void approve()}>ยืนยันผลตรวจ V2 (ไม่เผยแพร่)</button></>}{message&&<p role="status">{message}</p>}</section>
}
