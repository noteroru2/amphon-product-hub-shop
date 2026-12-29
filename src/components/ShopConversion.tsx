import { useState } from 'react'
import { supabase } from '../lib/supabase'

type Contact = {channel:string, clicks:number, leads:number, linked:number}
const channels:Record<string,string> = { ORGANIC_SEARCH:'ค้นหาธรรมชาติ', AI_REFERRAL:'ส่งต่อจาก AI', UNKNOWN:'ไม่ทราบที่มา', OTHER:'อื่น ๆ' }
type Summary = {orders:number,paid:number,value:number,open:number,events:{event:string,device:string,rail:string,n:number}[]}
const labels:Record<string,string> = {view_item:'เปิดสินค้า',select_item:'เลือกสินค้า',add_to_cart:'ใส่ตะกร้า',begin_checkout:'เริ่มสั่งซื้อ',line_click:'กด LINE',login_start:'เปิดหน้าเข้าสู่ระบบ',login_success:'เข้าสู่ระบบสำเร็จ',add_payment_info:'เลือกวิธีชำระ',checkout_error:'ข้อผิดพลาดตอนสั่งซื้อ',payment_cancel:'กลับจาก Stripe โดยยกเลิก',buy_now:'ซื้อเลย'}
export default function ShopConversion(){
  const [contacts,setContacts] = useState<Contact[] | null>(null)
  const [data,setData] = useState<Summary|null>(null)
  const [status,setStatus] = useState('')
  async function refresh(){
    setStatus('กำลังโหลด…')
    const [result,report] = await Promise.all([
      supabase?.rpc('shop_conversion_summary'),
      supabase?.rpc('shop_seo_contact_summary'),
    ])
    setContacts(report && !report.error && Array.isArray(report.data) ? report.data : null)
    if(!result || result.error){setStatus('ยังโหลดสถิติไม่ได้ กรุณาลองใหม่');return}
    setData(result.data)
    setStatus('')
  }
  return <details className="panel" style={{padding:16,marginBottom:16}} onToggle={e=>{if(e.currentTarget.open)void refresh()}}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Shop Conversion · 30 วันล่าสุด</summary>
    <p role="status">{status}</p>
    {!status && <>
      <h3>ที่มาของการคลิก LINE จาก Shop</h3>
      {contacts === null ? <p>ยังโหลดรายงานที่มาของการคลิกไม่ได้</p> : !contacts.length ? <p>ยังไม่มีการคลิกที่บันทึกไว้</p> :
        <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left'}}>
          <thead><tr><th>ช่องทาง</th><th>คลิก</th><th>ร้านยืนยันว่าเป็นลูกค้าสนใจ</th><th>คลิกที่เชื่อมกับการขาย</th></tr></thead>
          <tbody>{contacts.map(row => <tr key={row.channel}><td>{channels[row.channel] || row.channel}</td><td>{row.clicks}</td><td>{row.leads}</td><td>{row.linked}</td></tr>)}</tbody>
        </table></div>}
      <small>นับครั้งที่คลิกผ่านลิงก์ติดตาม คนเดิมคลิกซ้ำได้ รายการที่ยังไม่ได้เชื่อมกับการขายอาจมีการซื้อแล้ว</small>
    </>}
    {data && <>
      <p>คำสั่งซื้อ {data.orders} รายการ · ชำระแล้ว {data.paid} รายการ · ยอดชำระ ฿{data.value.toLocaleString()} · รอรับเงิน ฿{data.open.toLocaleString()}</p>
      <small>นับเหตุการณ์ที่เบราว์เซอร์ส่งมาหลังเปิดระบบ คนเดิมทำหลายครั้งได้ ยอดชำระอ้างอิงคำสั่งซื้อในฐานข้อมูล</small>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left'}}><thead><tr><th>เหตุการณ์</th><th>หน้าจอ</th><th>วิธีจ่าย</th><th>ครั้ง</th></tr></thead>
        <tbody>{data.events.map(x=><tr key={x.event+x.device+x.rail}><td>{labels[x.event]||x.event}</td><td>{x.device==='mobile'?'มือถือ':'จอใหญ่'}</td><td>{x.rail==='OTHER'?'—':x.rail}</td><td>{x.n}</td></tr>)}</tbody>
      </table></div>
    </>}
  </details>
}
