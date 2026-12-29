import type { StoreProduct } from './store-api'

export const SITE_URL = (import.meta.env.PUBLIC_SITE_URL || 'https://shop.amphon.co.th').replace(/\/$/, '')

export function absoluteUrl(path: string) {
  return new URL(path, `${SITE_URL}/`).toString()
}

export function asciiSlug(value: string) {
  const slug = value
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-')
    .toLowerCase()
  return slug || 'item'
}

export function productSlug(product: Pick<StoreProduct, 'title' | 'listingSlug'>) {
  return product.listingSlug?.trim() || asciiSlug(product.title)
}

export function productSegment(product: Pick<StoreProduct, 'title' | 'sku' | 'listingSlug'>) {
  return `${productSlug(product)}-${product.sku.toLowerCase()}`
}

export function productPath(product: Pick<StoreProduct, 'title' | 'sku' | 'listingSlug'>) {
  return `/p/${productSegment(product)}/`
}

export function extractSkuFromProductSegment(segment: string) {
  const decoded = decodeURIComponent(segment).toUpperCase()
  const match = decoded.match(/(AT-[A-Z0-9]{2,5}-\d{4}-\d{6})$/)
  return match?.[1] || null
}

export function formatPrice(price: number) {
  return new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: 'THB',
    maximumFractionDigits: 0,
  }).format(price)
}

export function formatThaiDate(value: string | null | undefined) {
  if (!value) return null
  // Inspection records may use a Buddhist year in an otherwise ISO date.
  // Normalize the year once before Intl formats it into the Thai calendar.
  const normalized = value.replace(/^(\d{4})(?=-)/, (year) => {
    const numeric = Number(year)
    return numeric >= 2400 && numeric <= 3000 ? String(numeric - 543) : year
  })
  const parts = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|$)/)
  if (parts) {
    const [, year, month, day] = parts.map(Number)
    const calendarDate = new Date(Date.UTC(year, month - 1, day))
    if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null
  }
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('th-TH', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Bangkok',
  }).format(date)
}

export function productDescription(product: StoreProduct) {
  const stockNote = product.availability === 'out_of_stock' ? 'สินค้าหมด • ' : product.availability === 'reserved' ? 'จองแล้ว • ' : ''
  if (!stockNote && !product.chipConflict && product.seoDescription?.trim() && !/฿|บาท|ราคา|จองแล้ว|สินค้าหมด/.test(product.seoDescription)) return `${stockNote}${product.seoDescription.trim()}`.slice(0, 165)
  const parts = [
    `${product.title} มือสอง`,
    product.brand ? `แบรนด์ ${product.brand}` : '',
    product.conditionPercent ? `สภาพประมาณ ${product.conditionPercent}%` : '',
    `ราคา ${formatPrice(product.price)}`,
    'ดูรูปและสเปกสินค้าจริงจาก AMPHON TRADING',
  ].filter(Boolean)
  return `${stockNote}${parts.join(' • ')}`.slice(0, 165)
}

export function availabilitySchema(product: StoreProduct) {
  return product.availability === 'available'
    ? 'https://schema.org/InStock'
    : 'https://schema.org/OutOfStock'
}

export function conditionSchema(_product: StoreProduct) {
  return 'https://schema.org/UsedCondition'
}


// Inspection dates describe work already completed; never display a future
// date as if the technician inspected a device before today. This is separate
// from warranty expiration, which legitimately may be in the future.
export function formatCompletedInspectionDate(
  value: string | null | undefined,
  now: Date = new Date(),
) {
  if (!value || !formatThaiDate(value)) return null
  const normalized = value.replace(/^(\d{4})(?=-)/, (year) => {
    const number = Number(year)
    return number >= 2400 && number <= 3000 ? String(number - 543) : year
  })
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|$)/)
  if (!match) return null

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ''
  const today = `${get('year')}-${get('month')}-${get('day')}`
  const recorded = `${match[1]}-${match[2]}-${match[3]}`
  return recorded > today ? null : formatThaiDate(value)
}
