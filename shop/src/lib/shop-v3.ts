import type { StoreProduct } from './store-api'

export const jobs = [
  { id: 'work', name: 'เรียน / ทำงาน', slugs: ['notebooks','macbooks','desktop-pcs'] },
  { id: 'game', name: 'เล่นเกม', slugs: ['gaming-laptops','gaming-pcs','gaming-consoles'] },
  { id: 'create', name: 'ตัดต่อวิดีโอ', slugs: ['macbooks','gaming-laptops','gaming-pcs'] },
  { id: 'photo', name: 'ถ่ายภาพ', slugs: ['cameras','camera-lenses'] },
]
export function ready(p: StoreProduct) {
  return p.status === 'published' && p.availability === 'available' && p.price > 0
}
export const coverOf = (p: StoreProduct) => p.images.find(i => i.isCover && i.url) ??
  [...p.images].sort((a,b) => a.sortOrder - b.sortOrder).find(i => i.url)
export function nameOf(p: StoreProduct) {
  const short = p.title.replace(/\s+(?:(?:intel(?: core)? |amd )?(?:i[3579][- ]\d|ryzen [3579] |r[3579]-\d|athlon |core ultra )|(?:rtx|gtx)\s?\d).*/i,'').trim()
  return short.length > 4 ? short : p.title
}
const plain = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
const capacity = (v:unknown) => plain(v).match(/\d+(?:\.\d+)?\s*(?:GB|TB)/i)?.[0].replace(/\s*/g,'').replace(/(gb|tb)/i,' $1').toUpperCase()
export function conflictingChip(p:StoreProduct) {
  const model=(v:unknown)=>plain(v).match(/Apple ([AM]\d+(?: Pro| Max| Ultra)?)/i)?.[1]?.toLowerCase()
  const cpu=model(p.specs?.cpu), gpu=model(p.specs?.gpu)
  return !!cpu && !!gpu && cpu!==gpu
}
export function highlights(p: StoreProduct) {
  const s = p.specs || {}
  const cpu = plain(s.cpu).replace(/^(?:Intel (?:Core )?|AMD )/i,'').split(/,|\s*\(| สูงสุด| \d+\s*(?:คอร์|GHz)/i)[0]
  const gpu = plain(s.gpu).replace(/^(?:NVIDIA (?:GeForce )?|AMD |Intel )/i,'').split(/,|\s*\(| \d+\s*GB/i)[0]
  const ram = capacity(s.ram)
  const drive = capacity(s.ssd || s.storage || s.capacity)
  const lines = [
    conflictingChip(p)?'ข้อมูลชิปไม่ตรงกัน กรุณาสอบถามร้าน':[cpu,gpu===cpu?'':gpu].filter(Boolean).join(' · '),
    [ram && 'RAM '+ram, drive && (s.ssd?'SSD ':'')+drive].filter(Boolean).join(' · ')
  ].filter(Boolean)
  if (!lines.length) lines.push([s.screen_size,s.refresh_rate,s.resolution].map(plain).filter(Boolean).join(' · ') || plain(p.model) || plain(p.categoryName))
  return lines.filter(v => v && v.toLowerCase() !== p.title.toLowerCase()).map(v=>v.slice(0,78))
}
export function matchesJob(p: StoreProduct, id:string) {
  const job = jobs.find(j=>j.id===id)
  if (!job) return true
  if (!job.slugs.includes(p.categorySlug || '')) return false
  if (id==='create') return Number.parseFloat(capacity(p.specs?.ram) || '0') >= 16
  return true
}
export const compact = (s:string) => s.toLowerCase().replace(/[\s._/-]+/g,'')
export function selectStock(stock:StoreProduct[], q:URLSearchParams) {
  const terms = (q.get('spec')||'').slice(0,80).split(/\s+/).map(compact).filter(Boolean)
  const job=q.get('use')||'', cat=q.get('category'), brand=q.get('brand')
  const out=stock.filter(p=>{
    if(!ready(p)||!matchesJob(p,job))return false
    if(cat && cat!==p.categorySlug && cat!==p.category)return false
    if(brand && brand!==p.brand)return false
    if(p.price<Number(q.get('min')||0)||p.price>Number(q.get('max')||Infinity))return false
    if(q.has('warranty') && !(p.warrantyUntil && Date.parse(p.warrantyUntil.slice(0,10)+'T23:59:59.999+07:00')>=Date.now()))return false
    if(!terms.length)return true
    const fields=[p.sku,p.title,p.brand,p.model,p.categoryName,...Object.values(p.specs||{})].map(plain).map(compact)
    return terms.every(t=>fields.some(v=>v.includes(t)))
  })
  if(q.get('sort')==='low')out.sort((a,b)=>a.price-b.price)
  if(q.get('sort')==='high')out.sort((a,b)=>b.price-a.price)
  return out
}
