import type { JobStatus } from './status'

export type LineKind = 'LABOUR' | 'PART'

/** The technician a job is assigned to (null = nobody yet). */
export interface Assignee {
  id: number
  name: string
}

export interface JobSummary {
  id: number
  number: string
  status: JobStatus
  plate: string
  vehicle: string
  customer: string
  complaint: string
  createdAt: string
  assignedTo: Assignee | null
}

export interface QuoteLine {
  id: number
  kind: LineKind
  description: string
  quantity: number
  unitPriceSen: number
  taxable: boolean
  subtotalSen: number
  taxSen: number
  /** The stock part this line takes when the quote is approved (null = not from stock). */
  partId: number | null
  partSku: string | null
}

/** A part on the workshop's shelf. onHand below zero = that many still to order. */
export interface Part {
  id: number
  sku: string
  name: string
  unitPriceSen: number
  onHand: number
  reorderLevel: number
  /** At or below the reorder level. */
  low: boolean
  /** Retired: not offered for new quote lines (its count, history and old quote lines stay). */
  retired: boolean
  /** When it was retired (ISO time), or null while in use. */
  retiredAt: string | null
}

/** What an edit may change: not the part number, not the count. */
export interface PartEdit {
  name: string
  unitPriceSen: number
  reorderLevel: number
}

export interface NewPart {
  sku: string
  name: string
  unitPriceSen: number
  onHand: number
  reorderLevel: number
}

/** One change to a part's count. jobId/jobNumber only for parts taken for a job; by = null for the customer. */
export interface StockMovement {
  id: number
  at: string
  change: number
  reason: 'COUNTED' | 'RECEIVED' | 'TAKEN'
  jobId: number | null
  jobNumber: string | null
  by: string | null
}

export type PhotoStage = 'BEFORE' | 'AFTER'

/** A photo of a job card (staff view; the image itself is fetched separately). */
export interface Photo {
  id: number
  publicKey: string
  stage: PhotoStage
  width: number
  height: number
  sizeBytes: number
  caption: string | null
  at: string
  by: string
}

export interface JobCard {
  id: number
  number: string
  status: JobStatus
  next: JobStatus[]
  complaint: string
  mileageKm: number | null
  createdAt: string
  vehicle: { id: number; plate: string; make: string; model: string; year: number | null }
  customer: { id: number; name: string; phone: string }
  quoteVersion: number
  lines: QuoteLine[]
  subtotalSen: number
  taxSen: number
  totalSen: number
  sstRatePercent: number
  /** Key of the customer's progress link (/t/<token>). */
  publicToken: string
  events: { from: JobStatus | null; to: JobStatus; at: string; note: string | null; by: Actor }[]
  assignedTo: Assignee | null
}

export type Actor = 'STAFF' | 'CUSTOMER'
export type Decision = 'APPROVE' | 'DECLINE'

/** What the customer's progress link shows (no ids, no personal details, no staff notes). */
export interface PublicJob {
  workshop: string
  number: string
  status: JobStatus
  plate: string
  vehicle: string
  complaint: string
  checkedInAt: string
  quoteVisible: boolean
  quoteVersion: number
  lines: Omit<QuoteLine, 'id' | 'partId' | 'partSku'>[]
  subtotalSen: number
  taxSen: number
  totalSen: number
  sstRatePercent: number
  canAnswer: boolean
  timeline: { status: JobStatus; at: string; by: Actor }[]
  /** Photos by their random key (no internal ids). */
  photos: { key: string; stage: PhotoStage; caption: string | null }[]
}

export interface CheckIn {
  customerName: string
  phone: string
  plate: string
  make: string
  model: string
  year?: number
  mileageKm?: number
  complaint: string
}

export interface NewLine {
  kind: LineKind
  description: string
  quantity: number
  unitPriceSen: number
  taxable: boolean
  /** Take this stock part when the quote is approved (part lines only). */
  partId?: number
}

/** An error from the API (RFC 9457 problem+json), with a message per field for a 400. */
/** api.image's message for a photo that has gone (errorText translates it). */
export const PHOTO_GONE = 'This photo is no longer there.'

export class ApiError extends Error {
  readonly status: number
  readonly fields: Record<string, string>

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

export type Role = 'ADVISOR' | 'TECHNICIAN'

/** The signed-in staff member. */
export interface Me {
  id: number
  username: string
  name: string
  role: Role
}

/** A member of staff as the advisor sees them (no password, ever). */
export interface StaffMember {
  id: number
  username: string
  name: string
  role: Role
  active: boolean
}

export interface NewStaff {
  username: string
  name: string
  role: Role
  password: string
}

/** Fired when the server says the session is gone, so the app shows the sign-in form. */
export const SIGNED_OUT_EVENT = 'kadkerja:signed-out'

// CSRF: the server sets the XSRF-TOKEN cookie; every change sends it back as X-XSRF-TOKEN.
// If the cookie is not there yet (first visit, or just after signing in), ask for one.
let fetchedToken: string | null = null

function cookieToken(): string | null {
  const m = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(document.cookie)
  return m ? decodeURIComponent(m[1]) : null
}

async function csrfToken(): Promise<string> {
  const fromCookie = cookieToken()
  if (fromCookie) return fromCookie
  if (!fetchedToken) fetchedToken = (await call<{ token: string }>('/api/auth/csrf')).token
  return fetchedToken
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? 'GET'
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  // The customer link has no session, so it needs no CSRF token.
  if (method !== 'GET' && !path.startsWith('/api/public/')) headers['X-XSRF-TOKEN'] = await csrfToken()
  let res: Response
  try {
    res = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that it is running.')
  }
  if (res.status === 401 && !path.startsWith('/api/auth/') && !path.startsWith('/api/public/')) {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
  }
  if (res.status === 204) return undefined as T
  if (res.ok) return (await res.json()) as T
  let body: { detail?: string; fields?: Record<string, string> } = {}
  try {
    body = await res.json()
  } catch {
    // Not problem+json (a proxy error page, say): fall back to the status text.
  }
  throw new ApiError(res.status, body.detail ?? `${res.status} ${res.statusText}`.trim(), body.fields ?? {})
}

/** A photo upload (multipart: the browser sets the boundary, so no Content-Type here). */
async function upload<T>(path: string, form: FormData): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method: 'POST',
      body: form,
      headers: { Accept: 'application/json', 'X-XSRF-TOKEN': await csrfToken() },
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that it is running.')
  }
  if (res.ok) return (await res.json()) as T
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
  let body: { detail?: string; fields?: Record<string, string> } = {}
  try {
    body = await res.json()
  } catch {
    // Not problem+json.
  }
  throw new ApiError(res.status, body.detail ?? `${res.status} ${res.statusText}`.trim(), body.fields ?? {})
}

/** An image as a Blob (fetched like the API, so it works with the session and in the browser demo). */
async function image(path: string): Promise<Blob> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that it is running.')
  }
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? PHOTO_GONE : `${res.status} ${res.statusText}`.trim())
  return res.blob()
}

const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body) })

/** Signing in or out changes the CSRF token: forget the one we fetched. */
const freshSession = <T>(p: Promise<T>) =>
  p.finally(() => {
    fetchedToken = null
  })

export const api = {
  me: () => call<Me>('/api/auth/me'),
  login: (username: string, password: string) => freshSession(post<Me>('/api/auth/login', { username, password })),
  logout: () => freshSession(post<void>('/api/auth/logout', {})),
  jobs: () => call<JobSummary[]>('/api/jobs'),
  myJobs: () => call<JobSummary[]>('/api/jobs?mine=true'),
  staff: () => call<StaffMember[]>('/api/staff'),
  addStaff: (body: NewStaff) => post<StaffMember>('/api/staff', body),
  deactivateStaff: (id: number) => post<StaffMember>(`/api/staff/${id}/deactivate`, {}),
  activateStaff: (id: number) => post<StaffMember>(`/api/staff/${id}/activate`, {}),
  setStaffPassword: (id: number, password: string) => post<StaffMember>(`/api/staff/${id}/password`, { password }),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<void>('/api/auth/password', { currentPassword, newPassword }),
  assign: (id: number, staffId: number | null) =>
    call<JobCard>(`/api/jobs/${id}/assignee`, { method: 'PUT', body: JSON.stringify({ staffId }) }),
  parts: () => call<Part[]>('/api/parts'),
  addPart: (body: NewPart) => post<Part>('/api/parts', body),
  editPart: (id: number, body: PartEdit) => call<Part>(`/api/parts/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  retirePart: (id: number) => post<Part>(`/api/parts/${id}/retire`, {}),
  unretirePart: (id: number) => post<Part>(`/api/parts/${id}/unretire`, {}),
  receivePart: (id: number, quantity: number) => post<Part>(`/api/parts/${id}/receive`, { quantity }),
  countPart: (id: number, onHand: number) => post<Part>(`/api/parts/${id}/count`, { onHand }),
  partHistory: (id: number) => call<StockMovement[]>(`/api/parts/${id}/movements`),
  photos: (id: number) => call<Photo[]>(`/api/jobs/${id}/photos`),
  addPhoto: (id: number, stage: PhotoStage, file: Blob, caption?: string) => {
    const form = new FormData()
    form.append('stage', stage)
    form.append('file', file, 'photo.jpg')
    if (caption?.trim()) form.append('caption', caption.trim())
    return upload<Photo>(`/api/jobs/${id}/photos`, form)
  },
  removePhoto: (id: number, photoId: number) =>
    call<void>(`/api/jobs/${id}/photos/${photoId}`, { method: 'DELETE' }),
  image,
  photoUrl: (id: number, photoId: number) => `/api/jobs/${id}/photos/${photoId}`,
  publicPhotoUrl: (token: string, key: string) => `/api/public/jobs/${encodeURIComponent(token)}/photos/${encodeURIComponent(key)}`,
  job: (id: number) => call<JobCard>(`/api/jobs/${id}`),
  checkIn: (body: CheckIn) => post<JobCard>('/api/jobs', body),
  addLine: (id: number, line: NewLine) => post<JobCard>(`/api/jobs/${id}/lines`, line),
  removeLine: (id: number, lineId: number) =>
    call<JobCard>(`/api/jobs/${id}/lines/${lineId}`, { method: 'DELETE' }),
  move: (id: number, to: JobStatus, note?: string) =>
    post<JobCard>(`/api/jobs/${id}/moves`, { to, note: note || undefined }),
  resetLink: (id: number) => post<JobCard>(`/api/jobs/${id}/link`, {}),
  publicJob: (token: string) => call<PublicJob>(`/api/public/jobs/${encodeURIComponent(token)}`),
  answer: (token: string, decision: Decision, quoteVersion: number, note?: string) =>
    post<PublicJob>(`/api/public/jobs/${encodeURIComponent(token)}/answer`, {
      decision,
      quoteVersion,
      note: note || undefined,
    }),
}
