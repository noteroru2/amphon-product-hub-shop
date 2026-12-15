import { useEffect, useState } from 'react'
import { activateWaitingHubWorker, getHubRegistration, inspectHubPwa } from '../lib/pwaRecovery'

type Props = { prepare: () => Promise<boolean>; release: () => void }
type Diagnostic = Awaited<ReturnType<typeof inspectHubPwa>>

export function PwaRecoveryPanel({ prepare, release }: Props) {
  const [info, setInfo] = useState<Diagnostic | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function check() {
    setBusy(true)
    try {
      const next = await inspectHubPwa()
      setInfo(next)
      setMessage(next.waiting || next.mismatch ? 'พบไฟล์แอปที่ควรอัปเดต' : 'ตรวจสอบการเชื่อมต่อแล้ว')
    } catch { setMessage('ตรวจสอบไม่สำเร็จ กรุณาลองใหม่เมื่อออนไลน์') }
    finally { setBusy(false) }
  }
  useEffect(() => {
    let alive = true
    void inspectHubPwa().then(next => { if (alive) setInfo(next) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  async function apply() {
    if (busy || !navigator.onLine) return
    if (!window.confirm('บันทึกงานและสำรองรูปต้นฉบับแล้วหรือยัง? แอปจะเปิดใหม่โดยไม่ลบร่างสินค้า')) return
    setBusy(true)
    let locked = false
    try {
      locked = await prepare()
      if (!locked) { setMessage('ยังมีงานหรือร่างที่บันทึกไม่ครบ กรุณาทำให้เสร็จก่อน'); return }
      const registration = await getHubRegistration()
      if (!registration) { setMessage('ไม่สามารถตรวจ Service Worker ได้'); return }
      await registration.update()
      if (!await activateWaitingHubWorker(registration)) {
        setMessage('ยังเปิดเวอร์ชันใหม่ไม่ได้ กรุณาปิดแอปหลังบันทึกงานแล้วเปิดใหม่')
        return
      }
      // The parent holds its navigation/save lock until reload or failure.
      window.location.reload()
    } catch { setMessage('อัปเดตไม่สำเร็จ ร่างสินค้าไม่ถูกลบ') }
    finally { if (locked) release(); setBusy(false) }
  }
  return (
    <section aria-label="ระบบอัปเดต Hub" style={{margin: '12px', padding: 14, background: '#fff', border: '1px solid #dbe1ea', borderRadius: 16}}>
      <strong>AMPHON Hub · ตรวจสอบและอัปเดตแอป</strong>
      <div style={{fontSize: 12, marginTop: 6, overflowWrap: 'anywhere'}}>
        {info ? <>
          <div>โดเมน: {info.origin} · {info.standalone ? 'PWA' : 'Browser'}</div>
          <div>แอป: {info.build.slice(0,12)} · เซิร์ฟเวอร์: {info.serverBuild?.slice(0,12) || 'ยังตรวจไม่ได้'}</div>
          <div>Backend: {info.apiReady ? 'เชื่อมต่อได้ (Health)' : 'ยังเชื่อมต่อไม่ได้'}</div>
          <div>{info.waiting || info.mismatch ? 'มีอัปเดต / เวอร์ชันไม่ตรง' : info.workerReady ? 'ตรวจ Service Worker ได้' : 'ยังตรวจ Service Worker ไม่ได้'}</div>
        </> : 'กำลังตรวจสอบเวอร์ชัน'}
      </div>
      <div style={{display:'flex', flexWrap:'wrap', gap:8, marginTop:10}}>
        <button type="button" disabled={busy} onClick={() => void check()}>ตรวจการเชื่อมต่อ</button>
        <button type="button" disabled={busy || !info?.workerReady} onClick={() => void apply()}>อัปเดตและเปิดใหม่</button>
      </div>
      <small role="status">{message || 'อัปเดตได้เมื่อกลับมาหน้าแรก ไม่ลบร่างหรือรูปที่เก็บในเครื่อง'}</small>
    </section>
  )
}
