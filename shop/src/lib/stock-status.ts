import type { StoreAvailability, StoreProduct } from './store-api'

/**
 * Fail closed when status and availability disagree. The stock source is AMPHON
 * System; a stale or partial feed must never make a sold unit purchasable.
 */
export function publicAvailability(product: StoreProduct): StoreAvailability {
  if (product.availability === 'out_of_stock') return 'out_of_stock'
  if (product.status !== 'published' && product.status !== 'reserved') return 'out_of_stock'
  if (product.availability === 'reserved' || product.status === 'reserved') return 'reserved'
  if (
    product.status === 'published' &&
    product.availability === 'available' &&
    Number.isFinite(product.price) &&
    product.price > 0
  ) return 'available'
  return 'out_of_stock'
}

export function validGtin(raw?: string | null) {
  const value = raw?.replace(/\s/g, '') || ''
  if (!/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return null
  const sum = [...value].reverse().reduce((n, digit, i) => n + Number(digit) * (i % 2 ? 3 : 1), 0)
  return sum % 10 === 0 ? value : null
}

export function priceIndex(products: StoreProduct[]) {
  const prices = [...new Map(products.filter(p => p.sku && publicAvailability(p) === 'available')
    .map(p => [p.sku, p.price] as const)).values()].sort((a,b) => a-b)
  const n = prices.length
  if (!n) return null
  const mid = Math.floor(n / 2)
  return { count: n, min: prices[0], max: prices[n-1],
    median: n < 3 ? null : n % 2 ? prices[mid] : (prices[mid-1] + prices[mid]) / 2 }
}

export function normalizeStoreProduct(product: StoreProduct): StoreProduct {
  const specs = { ...product.specs }
  for (const key of ['cpu','gpu']) {
    if (/^(?:n\/?a|null|undefined|-)$/i.test(String(specs[key] ?? '').trim())) delete specs[key]
  }
  const chip = (v: unknown) => String(v ?? '').match(/\bApple ([AM]\d+(?: Pro| Max| Ultra)?)\b/i)?.[1]?.toLowerCase()
  const cpu = chip(specs.cpu), gpu = chip(specs.gpu)
  const chipConflict = product.chipConflict || Boolean(cpu && gpu && cpu !== gpu)
  if (chipConflict) {
    delete specs.cpu
    delete specs.gpu
  }
  const mpn = product.mpn?.trim()
  return { ...product, specs, chipConflict, availability: publicAvailability(product),
    gtin: validGtin(product.gtin),
    mpn: mpn && mpn.length <= 70 && !/^(?:n\/?a|unknown|-|none)$/i.test(mpn) && mpn !== product.sku ? mpn : null }
}
