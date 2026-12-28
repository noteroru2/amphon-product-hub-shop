import { canonicalWarrantyDate } from './warrantyDate'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { HoldUnit, DuplicateIdentifierMatch, EmployeeActivity, EmployeeSummary, ProductActivity, ProductDraft, ProductImageDraft, ProductStatus, ProductSummary, Profile, UserRole } from '../types/product'
import { validateReadyToList } from './productSchemas'
import { errorMessage } from './errors'

const r2Api = (import.meta.env.VITE_R2_UPLOAD_API as string | undefined)?.replace(/\/$/, '')

const ACTIVE_INVENTORY_STATUSES: ProductStatus[] = ['draft', 'photo_ready', 'ready_to_list', 'published', 'reserved', 'repair', 'consignment']

export function normalizeIdentifier(value?: string) {
  return (value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export const STATUS_TRANSITIONS: Record<ProductStatus, ProductStatus[]> = {
  draft: ['draft', 'photo_ready', 'ready_to_list', 'repair', 'consignment', 'cancelled'],
  photo_ready: ['draft', 'photo_ready', 'ready_to_list', 'repair', 'consignment', 'cancelled'],
  ready_to_list: ['draft', 'photo_ready', 'ready_to_list', 'published', 'reserved', 'sold', 'repair', 'consignment', 'cancelled'],
  published: ['ready_to_list', 'published', 'reserved', 'sold', 'repair', 'cancelled'],
  reserved: ['ready_to_list', 'published', 'reserved', 'sold', 'cancelled'],
  sold: ['sold', 'returned'],
  repair: ['draft', 'photo_ready', 'ready_to_list', 'repair', 'consignment', 'cancelled'],
  consignment: ['draft', 'photo_ready', 'ready_to_list', 'published', 'reserved', 'sold', 'consignment', 'returned', 'cancelled'],
  returned: ['returned'],
  cancelled: ['cancelled'],
}

export function allowedStatuses(current: ProductStatus | undefined, role: UserRole, oneManaged = false): ProductStatus[] {
  if (!current) return ['draft', 'photo_ready', 'ready_to_list', 'repair', 'consignment']
  const base = STATUS_TRANSITIONS[current] ?? [current]
  if (oneManaged) {
    const systemOwned: ProductStatus[] = ['reserved', 'sold', 'repair', 'returned', 'cancelled']
    if (systemOwned.includes(current)) return [current]
    return base.filter(status => !systemOwned.includes(status))
  }
  if (role === 'owner' || role === 'admin') {
    if (current === 'returned' || current === 'cancelled') return Array.from(new Set([...base, 'draft']))
  }
  return base
}

function client() {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  return supabase
}

function canSeeFinancials(role: UserRole) {
  return role === 'owner' || role === 'admin'
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function mapProduct(row: any, financial?: any): ProductSummary {
  const images = [...(row.product_images ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((image) => ({
      id: image.id as string,
      objectKey: image.object_key as string,
      publicUrl: image.public_url ?? undefined,
      sortOrder: image.sort_order as number,
      isCover: Boolean(image.is_cover),
      imageRole: image.image_role ?? undefined,
    }))

  return {
    id: row.id,
    sku: row.sku ?? '',
    category: row.category,
    subtype: row.subtype ?? undefined,
    brand: row.brand ?? undefined,
    model: row.model ?? undefined,
    serialNumber: row.serial_number ?? undefined,
    title: row.title,
    price: numberOrUndefined(row.price) ?? 0,
    cost: numberOrUndefined(financial?.cost),
    oneManaged: Boolean(row.one_managed),
    intakeGroupId: row.one_intake_group_id ?? undefined,
    quantityRemaining: numberOrUndefined(row.quantity_remaining),
    quantityTotal: numberOrUndefined(row.quantity_total),
    holdUnits: row.hold_units ?? [],
    quantityReserved: numberOrUndefined(row.quantity_reserved),
    retailPrice: numberOrUndefined(row.one_retail_price),
    quickSalePrice: numberOrUndefined(row.one_quick_sale_price),
    dealerPrice: numberOrUndefined(row.one_dealer_price),
    absoluteFloorPrice: numberOrUndefined(row.one_absolute_floor_price),
    stockAgeDays: numberOrUndefined(row.one_stock_age_days),
    agingBucket: row.one_aging_bucket ?? undefined,
    dealerEligibility: row.one_dealer_eligibility ?? undefined,
    priceStrategy: row.one_price_strategy ?? undefined,
    turnoverRuleVersion: row.one_turnover_rule_version ?? undefined,
    turnoverRuleCohort: row.one_turnover_rule_cohort ?? undefined,
    pricingUpdatedAt: row.one_pricing_updated_at ?? undefined,
    status: row.status,
    conditionPercent: numberOrUndefined(row.condition_percent),
    warrantyUntil: row.warranty_until ?? undefined,
    defects: row.defects ?? undefined,
    notes: row.notes ?? undefined,
    specs: row.specs ?? {},
    images,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    soldAt: row.sold_at ?? undefined,
  }
}

export async function loadProfile(userId: string): Promise<Profile> {
  const { data, error } = await client().from('profiles').select('id,display_name,role,active').eq('id', userId).single()
  if (error) {
    const detail = [error.message, error.details, error.hint].filter(Boolean).join(' · ')
    if (error.code === 'PGRST116') {
      throw new Error('ไม่พบโปรไฟล์พนักงาน กรุณาให้ผู้ดูแลระบบตรวจสอบบัญชีนี้')
    }
    throw new Error(detail || 'โหลดโปรไฟล์พนักงานไม่สำเร็จ')
  }
  return {
    id: data.id,
    displayName: data.display_name || 'พนักงาน',
    role: data.role as UserRole,
    active: data.active,
  }
}

export async function listProducts(role: UserRole): Promise<ProductSummary[]> {
  const db = client()
  const rows: any[] = []
  // The database groups before pagination; counts include every physical unit.
  for (let offset = 0; ; offset += 500) {
    const { data: page, error } = await db.rpc('hub_list_inventory', { p_limit: 500, p_offset: offset })
    if (error) throw error
    rows.push(...(page ?? []))
    if (!page || page.length < 500) break
  }
  const data = rows

  let financialById = new Map<string, any>()
  if (canSeeFinancials(role) && data?.length) {
    const ids = data.map((row: any) => row.id)
    const { data: financials, error: financialError } = await db.from('product_financials').select('product_id,cost').in('product_id', ids)
    if (financialError) throw financialError
    financialById = new Map((financials ?? []).map((row: any) => [row.product_id, row]))
  }

  return (data ?? []).map((row: any) => mapProduct(row, financialById.get(row.id)))
}

export async function findDuplicateIdentifier(identifier?: string, excludeProductId?: string): Promise<DuplicateIdentifierMatch | null> {
  const normalized = normalizeIdentifier(identifier)
  if (!normalized) return null
  const db = client()
  const { data, error } = await db.rpc('find_active_product_by_identifier', { identifier_value: identifier ?? '' })
  if (error) throw error
  const row = (data ?? []).find((item: any) => item.id !== excludeProductId)
  if (!row) return null
  return {
    id: String(row.id),
    sku: String(row.sku ?? ''),
    title: String(row.title ?? ''),
    status: row.status as ProductStatus,
    serialNumber: String(row.serial_number ?? ''),
  }
}

// A save must read its own product, not search the filtered/limited inventory.
export async function loadProduct(productId: string, role: UserRole): Promise<ProductSummary> {
  const db = client()
  const { data, error } = await db.from('products')
    .select('*,product_images(id,object_key,public_url,sort_order,is_cover,image_role)')
    .eq('id', productId).single()
  if (error) throw error
  let financial
  if (canSeeFinancials(role)) {
    const result = await db.from('product_financials').select('cost').eq('product_id', productId).maybeSingle()
    if (result.error) throw result.error
    financial = result.data
  }
  return mapProduct(data, financial)
}

export async function listProductActivity(productId: string, limit = 20): Promise<ProductActivity[]> {
  const db = client()
  const { data, error } = await db
    .from('activity_logs')
    .select('id,actor_id,action,metadata,created_at')
    .eq('product_id', productId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error

  const actorIds = Array.from(new Set((data ?? []).map((row: any) => row.actor_id).filter(Boolean))) as string[]
  const names = new Map<string, string>()
  if (actorIds.length) {
    const { data: profiles, error: profileError } = await db.from('profiles').select('id,display_name').in('id', actorIds)
    if (profileError) throw profileError
    for (const profile of profiles ?? []) names.set(String(profile.id), String(profile.display_name || 'พนักงาน'))
  }

  return (data ?? []).map((row: any) => ({
    id: Number(row.id),
    action: String(row.action),
    actorId: row.actor_id ?? undefined,
    actorName: row.actor_id ? names.get(String(row.actor_id)) || 'พนักงาน' : 'ระบบ',
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  }))
}

export async function quickChangeProductStatus(productId: string, desiredStatus: ProductStatus, profile: Profile): Promise<ProductSummary> {
  const db = client()
  const { data: existing, error: existingError } = await db
    .from('products')
    .select('status,one_managed')
    .eq('id', productId)
    .single()
  if (existingError) throw existingError

  const currentStatus = existing.status as ProductStatus
  const allowed = allowedStatuses(currentStatus, profile.role, Boolean(existing.one_managed))
  if (!allowed.includes(desiredStatus)) {
    throw new Error(`ไม่อนุญาตให้เปลี่ยนสถานะจาก ${currentStatus} เป็น ${desiredStatus}`)
  }
  if (['ready_to_list', 'published'].includes(desiredStatus)) {
    throw new Error('การเปลี่ยนเป็นพร้อมลงขาย/เผยแพร่ ต้องเปิดสินค้าและตรวจความครบถ้วนก่อน')
  }

  const { error } = await db
    .from('products')
    .update({ status: desiredStatus, updated_by: profile.id })
    .eq('id', productId).eq('status', currentStatus).select('id').single()
  if (error) throw error

  if (currentStatus !== desiredStatus) {
    await logActivity(productId, 'status_changed', { from: currentStatus, to: desiredStatus, source: 'quick_action' })
    await logActivity(productId, 'quick_status_action', { status: desiredStatus })
  }

  return loadProduct(productId, profile.role)
}

export function draftFromProduct(product: ProductSummary, ownerUserId?: string): ProductDraft {
  return {
    localId: `remote:${product.id}`,
    ownerUserId,
    remoteProductId: product.id,
    sku: product.sku,
    category: product.category,
    subtype: product.subtype,
    brand: product.brand,
    model: product.model,
    serialNumber: product.serialNumber,
    title: product.title,
    price: product.price || undefined,
    cost: product.cost,
    oneManaged: product.oneManaged,
    retailPrice: product.retailPrice,
    quickSalePrice: product.quickSalePrice,
    dealerPrice: product.dealerPrice,
    absoluteFloorPrice: product.absoluteFloorPrice,
    stockAgeDays: product.stockAgeDays,
    agingBucket: product.agingBucket,
    dealerEligibility: product.dealerEligibility,
    priceStrategy: product.priceStrategy,
    turnoverRuleVersion: product.turnoverRuleVersion,
    turnoverRuleCohort: product.turnoverRuleCohort,
    pricingUpdatedAt: product.pricingUpdatedAt,
    conditionPercent: product.conditionPercent,
    warrantyUntil: product.warrantyUntil,
    defects: product.defects,
    notes: product.notes,
    specs: product.specs ?? {},
    status: product.status,
    originalStatus: product.status,
    images: product.images.map((image) => ({
      id: image.id,
      name: image.objectKey.split('/').pop() || 'image.jpg',
      previewUrl: image.publicUrl,
      isCover: image.isCover,
      order: image.sortOrder,
      remoteImageId: image.id,
      objectKey: image.objectKey,
      publicUrl: image.publicUrl,
      imageRole: image.imageRole,
    })),
    deletedRemoteImages: [],
    currentStep: 4,
    updatedAt: Date.now(),
  }
}

async function employeeApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!r2Api) throw new Error('ยังไม่ได้ตั้งค่า VITE_R2_UPLOAD_API')
  const session = await currentSession()
  const response = await fetch(`${r2Api}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${session.access_token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  })
  const result = await response.json().catch(() => ({})) as any
  if (!response.ok) throw new Error(result?.error || `Employee API failed (${response.status})`)
  return result as T
}

export async function listEmployees(): Promise<EmployeeSummary[]> {
  const result = await employeeApi<{ employees: EmployeeSummary[] }>('/employees')
  return result.employees ?? []
}

export async function listEmployeeActivity(): Promise<EmployeeActivity[]> {
  const result = await employeeApi<{ activity: EmployeeActivity[] }>('/employees/activity')
  return result.activity ?? []
}

export async function createEmployee(input: { email: string; displayName: string; role: UserRole }): Promise<{ employee: EmployeeSummary; temporaryPassword: string }> {
  return await employeeApi('/employees', { method: 'POST', body: JSON.stringify(input) })
}

export async function updateEmployee(employeeId: string, patch: { displayName?: string; role?: UserRole; active?: boolean }): Promise<void> {
  await employeeApi(`/employees/${encodeURIComponent(employeeId)}`, { method: 'PATCH', body: JSON.stringify(patch) })
}

export async function resetEmployeePassword(employeeId: string): Promise<string> {
  const result = await employeeApi<{ temporaryPassword: string }>(`/employees/${encodeURIComponent(employeeId)}/reset-password`, { method: 'POST' })
  return result.temporaryPassword
}

async function currentSession(): Promise<Session> {
  const { data, error } = await client().auth.getSession()
  if (error) throw error
  if (!data.session) throw new Error('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่')
  return data.session
}

async function uploadObject(productId: string, image: ProductImageDraft) {
  if (!r2Api) throw new Error('ยังไม่ได้ตั้งค่า VITE_R2_UPLOAD_API')
  if (!image.blob) throw new Error('ไม่พบไฟล์รูปในเครื่อง')
  const session = await currentSession()
  const response = await fetch(`${r2Api}/upload`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${session.access_token}`,
      'content-type': image.blob.type || 'image/jpeg',
      'x-product-id': productId,
      'x-filename': encodeURIComponent(image.name || 'image.jpg'),
    },
    body: image.blob,
  })
  const result = await response.json().catch(() => ({})) as { objectKey?: string; publicUrl?: string; error?: string }
  if (!response.ok || !result.objectKey) throw new Error(result.error || `R2 upload failed (${response.status})`)
  return { objectKey: result.objectKey, publicUrl: result.publicUrl }
}

async function deleteObject(productId: string, objectKey: string) {
  if (!r2Api) return
  // A grouped listing shares R2 objects across unit metadata.
  const { count, error } = await client().from('product_images')
    .select('id', { count: 'exact', head: true }).eq('object_key', objectKey).neq('product_id', productId)
  if (error) throw error
  if (count && count > 0) return
  const session = await currentSession()
  const response = await fetch(`${r2Api}/object`, {
    method: 'DELETE',
    headers: {
      authorization: `Bearer ${session.access_token}`,
      'x-product-id': productId,
      'x-object-key': objectKey,
    },
  })
  if (!response.ok && response.status !== 404) {
    const result = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(result.error || `R2 delete failed (${response.status})`)
  }
}

export interface SaveProductHooks {
  onStage?: (stage: string) => void
  onRemoteCreated?: (productId: string, sku: string) => Promise<void> | void
  onUploadStart?: (imageId: string) => void
  onUploadDone?: (imageId: string, remote: { remoteImageId: string; objectKey: string; publicUrl?: string }) => Promise<void> | void
  onUploadError?: (imageId: string, message: string) => void
}

export async function saveProduct(draft: ProductDraft, profile: Profile, hooks: SaveProductHooks = {}): Promise<ProductSummary> {
  const attemptId = crypto.randomUUID()
  let productId = draft.remoteProductId
  let stage = 'validate'
  const startedAt = Date.now()
  const diagnostic = (action: string, extra: Record<string, unknown> = {}) => {
    if (!productId) return
    void logActivity(productId, action, {
      attempt_id: attemptId, stage, client_revision: 'save-diagnostics-v2',
      requested_status: draft.status, spec_field_count: Object.keys(draft.specs ?? {}).length,
      image_count: draft.images.length, duration_ms: Date.now() - startedAt, ...extra,
    })
  }
  diagnostic('product_save_started')
  try {
    const saved = await saveProductCore(draft, profile, {
      ...hooks,
      onStage: (next) => { stage = next; hooks.onStage?.(next) },
      onRemoteCreated: async (id, sku) => {
        productId = id
        diagnostic('product_save_started')
        await hooks.onRemoteCreated?.(id, sku)
      },
    })
    diagnostic('product_save_verified', { saved_status: saved.status, saved_spec_field_count: Object.keys(saved.specs ?? {}).length })
    return saved
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
    diagnostic('product_save_failed', { error: errorMessage(error), error_code: code })
    throw error
  }
}

async function saveProductCore(draft: ProductDraft, profile: Profile, hooks: SaveProductHooks): Promise<ProductSummary> {
  // Keep retry checkpoints on the submitted snapshot as well as in React.
  draft = { ...draft, images: draft.images.map(image => ({ ...image })) }
  if (!draft.category) throw new Error('กรุณาเลือกประเภทสินค้า')
  const db = client()
  const title = (draft.title || [draft.brand, draft.model].filter(Boolean).join(' ')).trim()
  if (!title) throw new Error('กรุณาระบุชื่อสินค้า')

  const desiredStatus = draft.status
  const newImages = draft.images.filter((image) => image.blob && !image.remoteImageId)

  hooks.onStage?.('check_duplicate')
  const duplicate = await findDuplicateIdentifier(draft.serialNumber, draft.remoteProductId)
  if (duplicate) {
    throw new Error(`Serial / IMEI นี้มีอยู่ในสต๊อกแล้ว: ${duplicate.sku} — ${duplicate.title}`)
  }

  let productId = draft.remoteProductId
  let sku = draft.sku || ''
  let existingStatus: ProductStatus | undefined
  let existingSerial = ''
  let existingOneManaged = false
  let existingImages: any[] = []
  const statusRequested = !productId || desiredStatus !== (draft.originalStatus ?? desiredStatus)
  if (productId) {
    hooks.onStage?.('load_current_product')
    const { data: existing, error: existingError } = await db.from('products').select('status,serial_number,one_managed,one_retail_price,product_images(id,sort_order,is_cover,image_role)').eq('id', productId).single()
    if (existingError) throw existingError
    existingStatus = existing.status as ProductStatus
    existingSerial = String(existing.serial_number ?? '')
    existingOneManaged = Boolean(existing.one_managed)
    existingImages = existing.product_images ?? []
    const allowed = allowedStatuses(existingStatus, profile.role, existingOneManaged)
    if (statusRequested && !allowed.includes(desiredStatus)) {
      throw new Error(`ไม่อนุญาตให้เปลี่ยนสถานะจาก ${existingStatus} เป็น ${desiredStatus}`)
    }
  }

  // Existing listings may predate the current required fields. Editing their
  // notes/specs must not be blocked by the gate for publishing a new listing.
  if (statusRequested) {
    if (['photo_ready', 'ready_to_list', 'published'].includes(desiredStatus) && draft.images.length === 0) {
      throw new Error('สถานะนี้ต้องมีรูปสินค้าอย่างน้อย 1 รูป')
    }
    if (['ready_to_list', 'published'].includes(desiredStatus)) validateReadyToList(draft)
  }
  if (['photo_ready', 'ready_to_list', 'published'].includes((statusRequested ? desiredStatus : existingStatus) ?? '') && existingImages.length > 0 && draft.images.length === 0) {
    throw new Error('สินค้าที่ลงขายต้องเหลือรูปอย่างน้อย 1 รูป หรือเปลี่ยนสถานะเป็นร่างก่อน')
  }

  const statusDuringUpload: ProductStatus = productId
    ? (existingStatus ?? desiredStatus)
    : (newImages.length ? 'draft' : desiredStatus)

  const basePayload = {
    category: draft.category,
    subtype: draft.subtype || null,
    brand: draft.brand || null,
    model: draft.model || null,
    title,
    serial_number: draft.serialNumber?.trim() || null,
    ...(!productId ? { status: statusDuringUpload } : {}),
    condition_percent: draft.conditionPercent ?? null,
    ...(existingOneManaged ? {} : { price: draft.price ?? null }),
    warranty_until: canonicalWarrantyDate(draft.warrantyUntil),
    defects: draft.defects || null,
    notes: draft.notes || null,
    specs: draft.specs ?? {},
    updated_by: profile.id,
  }

  hooks.onStage?.('write_details')
  if (!productId) {
    const { data, error } = await db.from('products').insert({ ...basePayload, created_by: profile.id }).select('id,sku').single()
    if (error) throw error
    const createdProductId = String(data.id)
    productId = createdProductId
    sku = String(data.sku || '')
    await hooks.onRemoteCreated?.(createdProductId, sku)
    await logActivity(createdProductId, 'product_created', { category: draft.category, status: desiredStatus })
  } else {
    const { error } = await db.from('products').update(basePayload).eq('id', productId).select('id').single()
    if (error) throw error
    await logActivity(productId, 'product_updated', { title })
    if (normalizeIdentifier(existingSerial) !== normalizeIdentifier(draft.serialNumber)) {
      await logActivity(productId, 'identifier_changed', { from: existingSerial || null, to: draft.serialNumber || null })
    }
  }

  if (!productId) throw new Error('Supabase did not return a product id')
  const savedProductId = productId

  if (canSeeFinancials(profile.role)) {
    hooks.onStage?.('write_financials')
    const { error } = await db.from('product_financials').upsert({
      product_id: savedProductId,
      cost: draft.cost ?? null,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    })
    if (error) throw error
  }

  hooks.onStage?.('delete_images')
  let deletedImageCount = 0
  for (const deleted of draft.deletedRemoteImages ?? []) {
    await deleteObject(savedProductId, deleted.objectKey)
    const { error } = await db.from('product_images').delete().eq('id', deleted.id).eq('product_id', savedProductId)
    if (error) throw error
    deletedImageCount += 1
  }
  if (deletedImageCount) await logActivity(savedProductId, 'images_deleted', { count: deletedImageCount })

  hooks.onStage?.('upload_images')
  let uploadFailed = false
  let uploadedCount = 0
  for (const image of newImages) {
    hooks.onUploadStart?.(image.id)
    try {
      const uploaded = await uploadObject(savedProductId, image)
      const { data, error } = await db.from('product_images').insert({
        product_id: savedProductId,
        object_key: uploaded.objectKey,
        public_url: uploaded.publicUrl ?? null,
        sort_order: image.order,
        is_cover: image.isCover,
        image_role: image.imageRole || (image.isCover ? 'cover' : 'other'),
        bytes: image.blob?.size ?? null,
        created_by: profile.id,
      }).select('id').single()
      if (error) throw error
      uploadedCount += 1
      Object.assign(image, { remoteImageId: data.id, objectKey: uploaded.objectKey, publicUrl: uploaded.publicUrl })
      await hooks.onUploadDone?.(image.id, { remoteImageId: data.id, objectKey: uploaded.objectKey, publicUrl: uploaded.publicUrl })
    } catch (error) {
      uploadFailed = true
      const message = errorMessage(error)
      hooks.onUploadError?.(image.id, message)
    }
  }
  if (uploadedCount) await logActivity(savedProductId, 'images_uploaded', { count: uploadedCount })

  hooks.onStage?.('reorder_images')
  const currentImages = [...draft.images].filter((image) => !(draft.deletedRemoteImages ?? []).some((deleted) => deleted.id === image.remoteImageId))
  const orderedRemote = currentImages.filter((image) => image.remoteImageId)
  for (let i = 0; i < orderedRemote.length; i++) {
    const image = orderedRemote[i]
    const role = image.imageRole || (image.isCover ? 'cover' : 'other')
    const previous = existingImages.find(item => item.id === image.remoteImageId)
    if (previous && previous.sort_order === i && previous.is_cover === image.isCover && previous.image_role === role) continue
    const { error } = await db.from('product_images').update({ sort_order: i, is_cover: image.isCover, image_role: role }).eq('id', image.remoteImageId!).eq('product_id', savedProductId).select('id').single()
    if (error) throw error
  }

  if (uploadFailed) {
    await logActivity(savedProductId, 'image_upload_incomplete', { uploaded_count: uploadedCount, pending_count: newImages.length - uploadedCount })
    if (!draft.remoteProductId) {
      const { error } = await db.from('products').update({ status: 'draft', updated_by: profile.id }).eq('id', savedProductId)
      if (error) throw error
    }
    throw new Error('บันทึกข้อมูลแล้ว แต่มีบางรูปอัปโหลดไม่สำเร็จ รูปที่สำเร็จถูกจำไว้แล้ว กด “ลองอัปโหลดอีกครั้ง” เพื่อส่งเฉพาะรูปที่ค้าง')
  }

  if (existingOneManaged) {
    hooks.onStage?.('share_intake_listing')
    const { error: shareError } = await db.rpc('hub_sync_intake_listing', { p_source_id: savedProductId })
    if (shareError) throw shareError
  }

  if (statusRequested) {
    hooks.onStage?.('finalize_status')
    let finalize = db.from('products').update({ status: desiredStatus, updated_by: profile.id }).eq('id', savedProductId)
    // Don't restore a stale availability after System/a colleague changes it.
    if (existingStatus) {
      const listingStatuses = ['draft', 'photo_ready', 'ready_to_list', 'published']
      finalize = listingStatuses.includes(existingStatus)
        ? finalize.in('status', listingStatuses)
        : finalize.eq('status', existingStatus)
    }
    const { error: finalizeError } = await finalize.select('id').single()
    if (finalizeError) throw finalizeError
  }
  if (statusRequested && existingStatus && existingStatus !== desiredStatus) {
    await logActivity(savedProductId, 'status_changed', { from: existingStatus, to: desiredStatus })
  }
  await logActivity(savedProductId, 'product_saved', { status: desiredStatus, image_count: draft.images.length })

  try {
    hooks.onStage?.('read_saved_product')
    return await loadProduct(savedProductId, profile.role)
  } catch (error) {
    throw new Error(`บันทึก ${sku} แล้ว แต่โหลดข้อมูลกลับไม่สำเร็จ: ${errorMessage(error)}`)
  }
}

export async function deleteProduct(product: ProductSummary) {
  await logActivity(product.id, 'product_deleted', { sku: product.sku, title: product.title })
  for (const image of product.images) {
    try { await deleteObject(product.id, image.objectKey) } catch { /* best effort cleanup */ }
  }
  const { error } = await client().from('products').delete().eq('id', product.id)
  if (error) throw error
}

export async function logActivity(productId: string, action: string, metadata: Record<string, unknown>) {
  try {
  const session = await currentSession()
  const { error } = await client().from('activity_logs').insert({
    actor_id: session.user.id,
    product_id: productId,
    action,
    metadata,
  })
  if (error) console.warn('activity log failed', error.message)
  } catch (error) {
    console.warn('activity log failed', errorMessage(error))
  }
}

export function subscribeInventory(onChange: () => void): RealtimeChannel | null {
  if (!supabase) return null
  return supabase
    .channel('inventory-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'product_images' }, onChange)
    .subscribe()
}

export async function removeRealtimeChannel(channel: RealtimeChannel) {
  if (!supabase) return
  await supabase.removeChannel(channel)
}


export async function toggleHubHold(unit: HoldUnit) {
  const { error } = await client().rpc('hub_set_hold', {
    p_id: unit.id, p_hold: !unit.hold, p_expected: unit.hold,
  })
  if (error) throw error
}
