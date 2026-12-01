/**
 * An in-browser stand-in for the kadkerja API, used only by the browser demo build
 * (`npm run build:demo`). It answers the same /api paths with the same JSON shapes and follows the
 * same workshop rules as the Spring Boot server (status moves, technician limits, quote editing,
 * quote versions, the customer's stale-quote guard), so the real pages run unchanged.
 *
 * It is NOT security: everything lives in the visitor's own browser. The real server does sign-in,
 * CSRF, rate limits and link expiry; here they are skipped or simplified.
 */
import type { Actor, Assignee, CheckIn, Decision, JobCard, JobSummary, LineKind, Me, NewLine, Part, Photo, PhotoStage, PublicJob, Role, StaffMember, StockMovement } from '../api'
import { STATUSES, type JobStatus } from '../status'

/** Published demo sign-ins (same as the server's demo profile). */
export const DEMO_PASSWORD = 'demo-kadkerja'
export const DEMO_STAFF: StaffMember[] = [
  { id: 1, username: 'advisor', name: 'Farah Demo', role: 'ADVISOR', active: true },
  { id: 2, username: 'tech', name: 'Hafiz Demo', role: 'TECHNICIAN', active: true },
]

/**
 * A member of staff in the demo. The password is kept as typed: it only ever lives in this
 * visitor's own browser storage (the real server stores bcrypt hashes only).
 */
interface DemoStaff extends StaffMember {
  password: string
}
const WORKSHOP = 'Demo Auto Workshop (browser demo)'
const SST_RATE = 8

interface Line {
  id: number
  kind: LineKind
  description: string
  quantity: number
  unitPriceSen: number
  taxable: boolean
  /** The stock part this line takes when the quote is approved, or null. */
  partId: number | null
}
/**
 * A part on the shelf (stored without the derived "low" and "retired"). retiredAt is missing on
 * parts saved before retiring existed: those are in use, like the server's V8 migration.
 */
type DemoPart = Omit<Part, 'low' | 'retired' | 'retiredAt'> & { retiredAt?: string | null }
/** A change to a part's count; jobId only for parts taken for a job. */
interface Movement {
  id: number
  partId: number
  jobId: number | null
  change: number
  reason: StockMovement['reason']
  at: string
  by: string | null
}
interface Event {
  from: JobStatus | null
  to: JobStatus
  at: string
  note: string | null
  by: Actor
}
interface Job {
  id: number
  status: JobStatus
  complaint: string
  mileageKm: number | null
  createdAt: string
  vehicleId: number
  customerId: number
  quoteVersion: number
  publicToken: string
  lines: Line[]
  events: Event[]
  /** Staff id of the technician, or null. */
  assignedTo: number | null
}
interface Vehicle {
  id: number
  plate: string
  make: string
  model: string
  year: number | null
  ownerId: number
}
interface Customer {
  id: number
  name: string
  phone: string
}

/** A photo kept in this browser as a data: URL (the server keeps bytes in its database). */
interface DemoPhoto extends Photo {
  jobId: number
  dataUrl: string
}

/** Photo limits of the browser demo: localStorage holds about 5 MB in all. */
export const DEMO_PHOTO_MAX_BYTES = 450 * 1024
export const DEMO_PHOTOS_TOTAL_BYTES = 1536 * 1024
const MAX_PHOTOS = 12

/** Everything the demo remembers (saved as JSON in localStorage). */
export interface DemoState {
  /**
   * 5 added photos (4 the parts shelf, 3 staff management, 2 assignment); older saved demos are
   * thrown away and seeded again.
   */
  version: 5
  seq: number
  signedIn: string | null
  staff: DemoStaff[]
  customers: Customer[]
  vehicles: Vehicle[]
  jobs: Job[]
  parts: DemoPart[]
  movements: Movement[]
  photos: DemoPhoto[]
}

export interface DemoResponse {
  status: number
  body?: unknown
  /** An image answer, as a data: URL. */
  image?: string
}

const NEXT: Record<JobStatus, JobStatus[]> = {
  RECEIVED: ['INSPECTING', 'CANCELLED'],
  INSPECTING: ['QUOTED', 'CANCELLED'],
  QUOTED: ['APPROVED', 'DECLINED', 'INSPECTING', 'CANCELLED'],
  APPROVED: ['IN_PROGRESS'],
  IN_PROGRESS: ['READY'],
  DECLINED: ['READY'],
  READY: ['COLLECTED'],
  COLLECTED: [],
  CANCELLED: [],
}
const TECH_MOVES = ['RECEIVED>INSPECTING', 'APPROVED>IN_PROGRESS', 'IN_PROGRESS>READY']
const quoteEditable = (s: JobStatus) => s === 'RECEIVED' || s === 'INSPECTING'
/** The front desk itself (seed data). */
const FRONT_DESK: Me = { id: 0, username: '', name: '', role: 'ADVISOR' }
const asMe = (s: StaffMember): Me => ({ id: s.id, username: s.username, name: s.name, role: s.role })
/** Never the password. */
const asStaffMember = (s: StaffMember): StaffMember => ({ id: s.id, username: s.username, name: s.name, role: s.role, active: s.active })

/** Same limits as the server: 12 characters to 72 bytes (bcrypt reads no more). */
function checkPassword(field: string, password: string) {
  if (password.length < 12) throw new Problem(400, 'Some fields need fixing.', { [field]: 'use at least 12 characters' })
  if (new TextEncoder().encode(password).length > 72) throw new Problem(400, 'Some fields need fixing.', { [field]: 'use at most 72 bytes (about 72 letters)' })
}

class Problem extends Error {
  readonly status: number
  readonly fields: Record<string, string>
  constructor(status: number, detail: string, fields: Record<string, string> = {}) {
    super(detail)
    this.status = status
    this.fields = fields
  }
}

/** 18 random bytes as 24 URL-safe characters, like the server's link tokens. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function normalizePlate(plate: string): string {
  return plate
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/(?<=[A-Z])(?=[0-9])|(?<=[0-9])(?=[A-Z])/g, ' ')
}

const digits = (phone: string) => phone.replace(/\D/g, '')
const tax = (sen: number, rate: number) => Math.floor((sen * rate + 50) / 100)
const lineSubtotal = (l: Line) => l.quantity * l.unitPriceSen
const lineTax = (l: Line) => (l.taxable ? tax(lineSubtotal(l), SST_RATE) : 0)

export class DemoBackend {
  state: DemoState
  private readonly now: () => Date

  constructor(state: DemoState, now: () => Date = () => new Date()) {
    this.state = state
    this.now = now
  }

  /** A fresh demo workshop: two staff, five cars at different steps. Names and numbers are made up. */
  static seeded(now: () => Date = () => new Date()): DemoBackend {
    const b = new DemoBackend(
      {
        version: 5,
        seq: 0,
        signedIn: null,
        staff: DEMO_STAFF.map((s) => ({ ...s, password: DEMO_PASSWORD })),
        customers: [],
        vehicles: [],
        jobs: [],
        parts: [],
        movements: [],
        photos: [],
      },
      now,
    )
    const ago = (minutes: number) => new Date(now().getTime() - minutes * 60_000).toISOString()
    const staffMove = (id: number, to: JobStatus, at: string, note: string | null = null) => b.move(id, to, note, FRONT_DESK, at)
    // A small shelf (made-up part numbers, as on the server's demo profile).
    const shelf = (sku: string, name: string, unitPriceSen: number, onHand: number, reorderLevel: number) =>
      b.addPart({ sku, name, unitPriceSen, onHand, reorderLevel }, 'Front desk', ago(600)).id
    const pads = shelf('BP-MYV-F', 'Front brake pads (set)', 12800, 6, 2)
    const oil = shelf('OIL-5W30-4', 'Engine oil 5W-30, 4 L', 11500, 3, 4)
    const coil = shelf('IGN-SAGA', 'Ignition coil', 18000, 1, 1)
    const battery = shelf('BAT-NS40ZL', 'Battery NS40ZL', 23000, 4, 1)

    const a = b.checkIn(
      { customerName: 'Aiman Demo', phone: '012-0000001', plate: 'PKR 1234', make: 'Perodua', model: 'Myvi', year: 2019, mileageKm: 84210, complaint: 'Squeaking brakes at low speed; service due.' },
      ago(180),
    )
    b.addLine(a.id, { kind: 'LABOUR', description: 'Brake inspection and service', quantity: 1, unitPriceSen: 6000, taxable: true })
    b.addLine(a.id, { kind: 'PART', description: 'Front brake pads (set)', quantity: 1, unitPriceSen: 12800, taxable: true, partId: pads })
    b.addLine(a.id, { kind: 'PART', description: 'Engine oil 5W-30, 4 L', quantity: 1, unitPriceSen: 11500, taxable: true, partId: oil })
    staffMove(a.id, 'INSPECTING', ago(170))
    staffMove(a.id, 'QUOTED', ago(120), 'Pads at 2 mm; oil change due.')

    const m = b.checkIn(
      { customerName: 'Mei Ling Demo', phone: '012-0000002', plate: 'PNG 8810', make: 'Honda', model: 'City', year: 2021, mileageKm: 40500, complaint: 'Air-con not cold.' },
      ago(150),
    )
    staffMove(m.id, 'INSPECTING', ago(140), 'Bay 2')

    const k = b.checkIn(
      { customerName: 'Kumar Demo', phone: '012-0000003', plate: 'BKE 5021', make: 'Proton', model: 'Saga', year: 2016, mileageKm: 132900, complaint: 'Engine light on.' },
      ago(300),
    )
    b.addLine(k.id, { kind: 'LABOUR', description: 'Diagnostic scan', quantity: 1, unitPriceSen: 5000, taxable: true })
    b.addLine(k.id, { kind: 'PART', description: 'Ignition coil', quantity: 1, unitPriceSen: 18000, taxable: true, partId: coil })
    staffMove(k.id, 'INSPECTING', ago(290))
    staffMove(k.id, 'QUOTED', ago(250))
    staffMove(k.id, 'APPROVED', ago(240), 'Approved by phone.')
    staffMove(k.id, 'IN_PROGRESS', ago(200))
    // The demo technician has two cars: one being inspected, one being repaired (as on the server).
    m.assignedTo = 2
    k.assignedTo = 2

    b.checkIn(
      { customerName: 'Siti Demo', phone: '012-0000004', plate: 'PJM 77', make: 'Toyota', model: 'Vios', year: 2018, mileageKm: 98000, complaint: 'Tyre rotation and alignment.' },
      ago(30),
    )

    const w = b.checkIn(
      { customerName: 'Wong Demo', phone: '012-0000005', plate: 'WXY 3388', make: 'Perodua', model: 'Axia', year: 2015, mileageKm: 151200, complaint: 'Battery flat in the morning.' },
      ago(420),
    )
    b.addLine(w.id, { kind: 'PART', description: 'Battery NS40ZL', quantity: 1, unitPriceSen: 23000, taxable: true, partId: battery })
    b.addLine(w.id, { kind: 'LABOUR', description: 'Charging system test', quantity: 1, unitPriceSen: 3000, taxable: false })
    staffMove(w.id, 'INSPECTING', ago(410))
    staffMove(w.id, 'QUOTED', ago(390))
    staffMove(w.id, 'APPROVED', ago(380), 'Approved on WhatsApp.')
    staffMove(w.id, 'IN_PROGRESS', ago(370))
    staffMove(w.id, 'READY', ago(330))
    return b
  }

  // ---- HTTP-shaped entry point ----

  /** Answers one API request the way the server would. */
  handle(method: string, url: string, body: unknown): DemoResponse {
    const [path, query = ''] = url.split('?')
    try {
      return this.route(method.toUpperCase(), path, (body ?? {}) as Record<string, unknown>, new URLSearchParams(query))
    } catch (e) {
      if (e instanceof Problem) {
        return { status: e.status, body: { detail: e.message, ...(Object.keys(e.fields).length ? { fields: e.fields } : {}) } }
      }
      throw e
    }
  }

  private route(method: string, path: string, body: Record<string, unknown>, query: URLSearchParams): DemoResponse {
    if (method === 'GET' && path === '/api/auth/csrf') return { status: 200, body: { headerName: 'X-XSRF-TOKEN', token: 'browser-demo' } }
    if (method === 'POST' && path === '/api/auth/login') return { status: 200, body: this.login(String(body.username ?? ''), String(body.password ?? '')) }

    const pm = /^\/api\/public\/jobs\/([^/]+)\/photos\/([^/]+)$/.exec(path)
    if (pm && method === 'GET') {
      const job = this.byToken(decodeURIComponent(pm[1]))
      const photo = this.state.photos.find((p) => p.jobId === job.id && p.publicKey === decodeURIComponent(pm[2]))
      if (!photo) throw new Problem(404, 'There is no such photo.')
      return { status: 200, image: photo.dataUrl }
    }
    let m = /^\/api\/public\/jobs\/([^/]+)(\/answer)?$/.exec(path)
    if (m) {
      const token = decodeURIComponent(m[1])
      if (method === 'GET' && !m[2]) return { status: 200, body: this.publicJob(token) }
      if (method === 'POST' && m[2]) {
        return { status: 200, body: this.answer(token, body.decision as Decision, Number(body.quoteVersion), body.note as string | undefined) }
      }
    }

    // Everything else needs a signed-in member of staff.
    const me = this.me()
    if (method === 'GET' && path === '/api/auth/me') return { status: 200, body: me }
    if (method === 'POST' && path === '/api/auth/logout') {
      this.state.signedIn = null
      return { status: 204 }
    }
    if (method === 'POST' && path === '/api/auth/password') {
      this.changeOwnPassword(me, body)
      return { status: 204 }
    }
    if (path === '/api/staff' || path.startsWith('/api/staff/')) {
      if (me.role !== 'ADVISOR') throw new Problem(403, 'Your role cannot do this, or the page is out of date (reload and try again).')
      if (method === 'GET' && path === '/api/staff') return { status: 200, body: this.staffList() }
      if (method === 'POST' && path === '/api/staff') return { status: 201, body: this.addStaff(body) }
      const sm = /^\/api\/staff\/(\d+)\/(deactivate|activate|password)$/.exec(path)
      if (sm && method === 'POST') return { status: 200, body: this.staffAction(me, Number(sm[1]), sm[2], body) }
    }
    if (path === '/api/parts' || path.startsWith('/api/parts/')) return this.partsRoute(method, path, body, me)
    if (path === '/api/jobs') {
      if (method === 'GET') return { status: 200, body: this.list(query.get('mine') === 'true' ? me.id : undefined) }
      if (method === 'POST') {
        if (me.role !== 'ADVISOR') throw new Problem(403, 'Only the service advisor checks in cars.')
        return { status: 201, body: this.view(this.checkIn(validCheckIn(body))) }
      }
    }
    const ph = /^\/api\/jobs\/(\d+)\/photos(?:\/(\d+))?$/.exec(path)
    if (ph) return this.photosRoute(method, Number(ph[1]), ph[2] ? Number(ph[2]) : null, body, me)
    m = /^\/api\/jobs\/(\d+)(?:\/(lines|moves|link|assignee)(?:\/(\d+))?)?$/.exec(path)
    if (m) {
      const id = Number(m[1])
      const [, , what, lineId] = m
      if (!what && method === 'GET') return { status: 200, body: this.view(this.find(id)) }
      if (what === 'lines' && !lineId && method === 'POST') return { status: 200, body: this.view(this.addLine(id, validLine(body), me)) }
      if (what === 'lines' && lineId && method === 'DELETE') return { status: 200, body: this.view(this.removeLine(id, Number(lineId), me)) }
      if (what === 'moves' && method === 'POST') {
        const to = body.to as JobStatus
        if (!STATUSES.includes(to)) throw new Problem(400, 'Some fields need fixing.', { to: 'must not be null' })
        const note = typeof body.note === 'string' ? body.note : null
        if (note && note.length > 500) throw new Problem(400, 'Some fields need fixing.', { note: 'size must be between 0 and 500' })
        return { status: 200, body: this.view(this.move(id, to, note, me)) }
      }
      if (what === 'assignee' && method === 'PUT') {
        if (me.role !== 'ADVISOR') throw new Problem(403, 'Your role cannot do this, or the page is out of date (reload and try again).')
        const staffId = body.staffId
        if (staffId !== null && staffId !== undefined && !Number.isInteger(staffId)) throw new Problem(400, 'The request could not be read.')
        return { status: 200, body: this.view(this.assign(id, (staffId as number | null | undefined) ?? null)) }
      }
      if (what === 'link' && method === 'POST') {
        if (me.role !== 'ADVISOR') throw new Problem(403, 'Only the service advisor can make a new customer link.')
        const job = this.find(id)
        job.publicToken = newToken()
        return { status: 200, body: this.view(job) }
      }
    }
    throw new Problem(404, 'Not found.')
  }

  // ---- photos ----

  private photosRoute(method: string, jobId: number, photoId: number | null, body: Record<string, unknown>, me: Me): DemoResponse {
    const job = this.find(jobId)
    const photo = () => {
      const p = this.state.photos.find((x) => x.jobId === jobId && x.id === photoId)
      if (!p) throw new Problem(404, `This job card has no photo ${photoId}.`)
      return p
    }
    if (photoId === null && method === 'GET') return { status: 200, body: this.photoList(jobId) }
    if (photoId !== null && method === 'GET') return { status: 200, image: photo().dataUrl }
    this.requireMayWorkOn(job, me)
    if (NEXT[job.status].length === 0) throw new Problem(409, `The photos of a ${job.status} job can no longer be changed.`)
    if (photoId !== null && method === 'DELETE') {
      const p = photo()
      this.state.photos = this.state.photos.filter((x) => x !== p)
      return { status: 204 }
    }
    if (photoId === null && method === 'POST') return { status: 201, body: this.addPhoto(job, body, me) }
    throw new Problem(404, 'Not found.')
  }

  private photoList(jobId: number): Photo[] {
    return this.state.photos.filter((p) => p.jobId === jobId).map(({ jobId: _job, dataUrl: _data, ...info }) => info)
  }

  /** The server's rules, plus the browser demo's storage limits. body: stage, caption, dataUrl (made by install.ts). */
  private addPhoto(job: Job, b: Record<string, unknown>, me: Me): Photo {
    const stage = b.stage
    if (stage !== 'BEFORE' && stage !== 'AFTER') throw new Problem(400, 'The request could not be read.')
    const caption = typeof b.caption === 'string' && b.caption.trim() ? b.caption.trim() : null
    if (typeof b.caption === 'string' && b.caption.length > 200) throw new Problem(400, 'Some fields need fixing.', { caption: 'size must be between 0 and 200' })
    if (stage === 'AFTER' && job.status !== 'IN_PROGRESS' && job.status !== 'READY') {
      throw new Problem(409, `After photos can be added once the repair has started (now ${job.status}).`)
    }
    if (this.state.photos.filter((p) => p.jobId === job.id).length >= MAX_PHOTOS) {
      throw new Problem(409, `A job card can have at most ${MAX_PHOTOS} photos. Remove one first.`)
    }
    const dataUrl = typeof b.dataUrl === 'string' ? b.dataUrl : ''
    if (!dataUrl) throw new Problem(400, 'Some fields need fixing.', { file: 'choose a photo' })
    const bytes = dataUrlBytes(dataUrl)
    const size = bytes ? imageSize(bytes) : null
    if (!bytes || !size) throw new Problem(400, 'Some fields need fixing.', { file: 'use a JPEG or PNG photo' })
    if (bytes.length > DEMO_PHOTO_MAX_BYTES) {
      throw new Problem(413, 'Some fields need fixing.', { file: 'too big for the browser demo (at most 450 KB after shrinking)' })
    }
    const used = this.state.photos.reduce((sum, p) => sum + p.sizeBytes, 0)
    if (used + bytes.length > DEMO_PHOTOS_TOTAL_BYTES) {
      throw new Problem(413, 'Some fields need fixing.', { file: "the browser demo's photo space is full; remove a photo or reset the demo" })
    }
    const photo: DemoPhoto = {
      id: ++this.state.seq,
      jobId: job.id,
      publicKey: newToken().slice(0, 16),
      stage: stage as PhotoStage,
      width: size.width,
      height: size.height,
      sizeBytes: bytes.length,
      caption,
      at: this.now().toISOString(),
      by: me.name || 'Front desk',
      dataUrl,
    }
    this.state.photos.push(photo)
    const { jobId: _job, dataUrl: _data, ...info } = photo
    return info
  }

  // ---- parts shelf ----

  private partsRoute(method: string, path: string, body: Record<string, unknown>, me: Me): DemoResponse {
    if (method === 'GET' && path === '/api/parts') return { status: 200, body: this.partList() }
    const hm = /^\/api\/parts\/(\d+)\/movements$/.exec(path)
    if (method === 'GET' && hm) return { status: 200, body: this.history(Number(hm[1])) }
    const em = /^\/api\/parts\/(\d+)$/.exec(path)
    if (method !== 'POST' && !(method === 'PUT' && em)) throw new Problem(404, 'Not found.')
    // Everyone sees the shelf; only the advisor changes it.
    if (me.role !== 'ADVISOR') throw new Problem(403, 'Your role cannot do this, or the page is out of date (reload and try again).')
    if (method === 'PUT' && em) {
      const part = this.part(Number(em[1]))
      // The part number and the count are not changed by an edit (extra fields are ignored).
      Object.assign(part, validPartEdit(body))
      return { status: 200, body: asPart(part) }
    }
    if (path === '/api/parts') return { status: 201, body: asPart(this.addPart(validPart(body), me.name)) }
    const rm = /^\/api\/parts\/(\d+)\/(retire|unretire)$/.exec(path)
    if (rm) {
      const part = this.part(Number(rm[1]))
      // Retiring a retired part keeps the first date.
      part.retiredAt = rm[2] === 'retire' ? (part.retiredAt ?? this.now().toISOString()) : null
      return { status: 200, body: asPart(part) }
    }
    const cm = /^\/api\/parts\/(\d+)\/(receive|count)$/.exec(path)
    if (!cm) throw new Problem(404, 'Not found.')
    const part = this.part(Number(cm[1]))
    const at = this.now().toISOString()
    if (cm[2] === 'receive') {
      const quantity = wholeNumber(body, 'quantity', 1, 9_999)
      part.onHand += quantity
      this.record(part.id, null, quantity, 'RECEIVED', at, me.name)
    } else {
      const counted = wholeNumber(body, 'onHand', 0, 99_999)
      const change = counted - part.onHand
      part.onHand = counted
      if (change !== 0) this.record(part.id, null, change, 'COUNTED', at, me.name)
    }
    return { status: 200, body: asPart(part) }
  }

  /** Sorted by part number, like the server. */
  private partList(): Part[] {
    return [...this.state.parts].sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0)).map(asPart)
  }

  addPart(p: Omit<DemoPart, 'id'>, by: string, at: string = this.now().toISOString()): DemoPart {
    const sku = p.sku.trim().toUpperCase()
    if (this.state.parts.some((x) => x.sku === sku)) throw new Problem(409, 'Some fields need fixing.', { sku: 'this part number is already in stock' })
    const part: DemoPart = { ...p, id: ++this.state.seq, sku, name: p.name.trim() }
    this.state.parts.push(part)
    if (part.onHand !== 0) this.record(part.id, null, part.onHand, 'COUNTED', at, by)
    return part
  }

  private part(id: number): DemoPart {
    const part = this.state.parts.find((p) => p.id === id)
    if (!part) throw new Problem(404, `There is no stock part ${id}.`)
    return part
  }

  private record(partId: number, jobId: number | null, change: number, reason: Movement['reason'], at: string, by: string | null) {
    this.state.movements.push({ id: ++this.state.seq, partId, jobId, change, reason, at, by })
  }

  /** Newest first, at most 50 (as on the server). */
  private history(partId: number): StockMovement[] {
    this.part(partId)
    return this.state.movements
      .filter((m) => m.partId === partId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 50)
      .map((m) => {
        const job = m.jobId === null ? undefined : this.state.jobs.find((j) => j.id === m.jobId)
        return { id: m.id, at: m.at, change: m.change, reason: m.reason, jobId: job ? job.id : null, jobNumber: job ? this.number(job) : null, by: m.by }
      })
  }

  /** The quote was just approved: its stock parts come off the shelf, once. May go below zero. */
  private takeForApproval(job: Job, by: string | null, at: string) {
    if (this.state.movements.some((m) => m.jobId === job.id && m.reason === 'TAKEN')) return
    const wanted = new Map<number, number>()
    for (const l of job.lines) if (l.partId !== null) wanted.set(l.partId, (wanted.get(l.partId) ?? 0) + l.quantity)
    for (const [partId, quantity] of [...wanted].sort((a, b) => a[0] - b[0])) {
      const part = this.state.parts.find((p) => p.id === partId)
      if (!part) continue
      part.onHand -= quantity
      this.record(partId, job.id, -quantity, 'TAKEN', at, by)
    }
  }

  // ---- staff ----

  private login(username: string, password: string): Me {
    const user = this.state.staff.find((s) => s.username === username.trim().toLowerCase())
    // Same answer for unknown user, wrong password and a deactivated account (as on the server).
    if (!user || !user.active || password !== user.password) throw new Problem(401, 'Wrong username or password.')
    this.state.signedIn = user.username
    return asMe(user)
  }

  private me(): Me {
    const user = this.state.staff.find((s) => s.username === this.state.signedIn)
    if (!user || !user.active) throw new Problem(401, 'Please sign in to continue.')
    return asMe(user)
  }

  /** Active people first, then by name (as on the server). */
  private staffList(): StaffMember[] {
    return [...this.state.staff]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      .map(asStaffMember)
  }

  private addStaff(b: Record<string, unknown>): StaffMember {
    const fields: Record<string, string> = {}
    const username = typeof b.username === 'string' ? b.username.trim().toLowerCase() : ''
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    const password = typeof b.password === 'string' ? b.password : ''
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) fields.username = '3-40 letters, digits, dots, dashes or underscores'
    if (!name) fields.name = 'must not be blank'
    else if (name.length > 100) fields.name = 'size must be between 0 and 100'
    if (b.role !== 'ADVISOR' && b.role !== 'TECHNICIAN') fields.role = 'must not be null'
    if (Object.keys(fields).length) throw new Problem(400, 'Some fields need fixing.', fields)
    checkPassword('password', password)
    if (this.state.staff.some((s) => s.username === username)) throw new Problem(409, 'Some fields need fixing.', { username: 'this username is taken' })
    const s: DemoStaff = { id: this.state.staff.reduce((max, x) => Math.max(max, x.id), 0) + 1, username, name, role: b.role as Role, active: true, password }
    this.state.staff.push(s)
    return asStaffMember(s)
  }

  /** Deactivate, reactivate or set a password, with the server's rules. */
  private staffAction(me: Me, id: number, action: string, b: Record<string, unknown>): StaffMember {
    const s = this.state.staff.find((x) => x.id === id)
    if (!s) throw new Problem(404, `There is no staff member ${id}.`)
    if (action === 'deactivate') {
      if (s.id === me.id) throw new Problem(409, 'You cannot deactivate your own account.')
      if (s.active) {
        if (s.role === 'ADVISOR' && this.state.staff.filter((x) => x.active && x.role === 'ADVISOR').length <= 1) {
          throw new Problem(409, 'Keep at least one active service advisor.')
        }
        s.active = false
        // Their open jobs go back to nobody; finished ones keep the name.
        for (const j of this.state.jobs) if (j.assignedTo === s.id && NEXT[j.status].length > 0) j.assignedTo = null
      }
    } else if (action === 'activate') {
      s.active = true
    } else {
      if (s.id === me.id) throw new Problem(409, 'Use "Change my password" for your own account.')
      const password = typeof b.password === 'string' ? b.password : ''
      checkPassword('password', password)
      s.password = password
    }
    return asStaffMember(s)
  }

  private changeOwnPassword(me: Me, b: Record<string, unknown>) {
    const s = this.state.staff.find((x) => x.id === me.id)!
    const next = typeof b.newPassword === 'string' ? b.newPassword : ''
    if (b.currentPassword !== s.password) throw new Problem(400, 'Some fields need fixing.', { currentPassword: 'this is not your current password' })
    checkPassword('newPassword', next)
    if (next === s.password) throw new Problem(400, 'Some fields need fixing.', { newPassword: 'choose a password different from the current one' })
    s.password = next
  }

  private assignee(id: number | null): Assignee | null {
    const s = id === null ? undefined : this.state.staff.find((x) => x.id === id)
    return s ? { id: s.id, name: s.name } : null
  }

  /** A technician may change only a job that is theirs or that nobody has yet. */
  private requireMayWorkOn(job: Job, me: Me) {
    if (me.role === 'TECHNICIAN' && job.assignedTo !== null && job.assignedTo !== me.id) {
      throw new Problem(403, `This job is assigned to ${this.assignee(job.assignedTo)?.name}. Ask the service advisor to reassign it.`)
    }
  }

  assign(id: number, staffId: number | null): Job {
    const job = this.find(id)
    if (staffId !== null) {
      const tech = this.state.staff.find((s) => s.id === staffId)
      if (!tech || !tech.active || tech.role !== 'TECHNICIAN') throw new Problem(409, 'Pick an active technician.')
    }
    if (NEXT[job.status].length === 0) throw new Problem(409, `A ${job.status} job cannot be reassigned.`)
    job.assignedTo = staffId
    return job
  }

  // ---- jobs ----

  checkIn(input: CheckIn, at: string = this.now().toISOString()): Job {
    const plate = normalizePlate(input.plate)
    let vehicle = this.state.vehicles.find((v) => v.plate === plate)
    if (vehicle) {
      const owner = this.customer(vehicle.ownerId)
      if (digits(owner.phone) === digits(input.phone)) {
        owner.name = input.customerName
        owner.phone = input.phone
      } else {
        vehicle.ownerId = this.addCustomer(input).id
      }
      const vid = vehicle.id
      if (this.state.jobs.some((j) => j.vehicleId === vid && NEXT[j.status].length > 0)) {
        throw new Problem(409, `${plate} already has an open job card; finish or cancel it first.`)
      }
    } else {
      vehicle = { id: ++this.state.seq, plate, make: input.make, model: input.model, year: input.year ?? null, ownerId: this.addCustomer(input).id }
      this.state.vehicles.push(vehicle)
    }
    const job: Job = {
      id: this.state.jobs.reduce((max, j) => Math.max(max, j.id), 0) + 1,
      status: 'RECEIVED',
      complaint: input.complaint,
      mileageKm: input.mileageKm ?? null,
      createdAt: at,
      vehicleId: vehicle.id,
      customerId: vehicle.ownerId,
      quoteVersion: 0,
      publicToken: newToken(),
      lines: [],
      events: [{ from: null, to: 'RECEIVED', at, note: null, by: 'STAFF' }],
      assignedTo: null,
    }
    this.state.jobs.push(job)
    return job
  }

  addLine(id: number, line: NewLine, me: Me = FRONT_DESK): Job {
    const job = this.find(id)
    this.requireMayWorkOn(job, me)
    requireEditable(job)
    const partId = line.partId ?? null
    if (partId !== null) {
      if (line.kind !== 'PART') throw new Problem(409, 'Only a part line can take a part from stock.')
      const part = this.part(partId)
      if (part.retiredAt) throw new Problem(409, `Part ${part.sku} is retired. Bring it back on the Parts page before quoting it.`)
    }
    job.lines.push({ id: ++this.state.seq, kind: line.kind, description: line.description.trim(), quantity: line.quantity, unitPriceSen: line.unitPriceSen, taxable: line.taxable, partId })
    return job
  }

  private removeLine(id: number, lineId: number, me: Me): Job {
    const job = this.find(id)
    this.requireMayWorkOn(job, me)
    requireEditable(job)
    const before = job.lines.length
    job.lines = job.lines.filter((l) => l.id !== lineId)
    if (job.lines.length === before) throw new Problem(404, `This job card has no quote line ${lineId}.`)
    return job
  }

  move(id: number, to: JobStatus, note: string | null, me: Me = FRONT_DESK, at: string = this.now().toISOString()): Job {
    const job = this.find(id)
    if (me.role !== 'ADVISOR' && !TECH_MOVES.includes(`${job.status}>${to}`)) {
      throw new Problem(403, `A technician cannot move a job from ${job.status} to ${to}; the service advisor does that.`)
    }
    this.requireMayWorkOn(job, me)
    if (!NEXT[job.status].includes(to)) throw new Problem(409, `A job that is ${job.status} cannot move to ${to}.`)
    if (to === 'QUOTED') {
      if (job.lines.length === 0) throw new Problem(409, 'Add at least one quote line before sending the quote.')
      job.quoteVersion++
    }
    job.events.push({ from: job.status, to, at, note: note?.trim() || null, by: 'STAFF' })
    job.status = to
    // Approved by phone or at the counter: the parts come off the shelf now.
    if (to === 'APPROVED') this.takeForApproval(job, me.id === 0 ? 'Front desk' : me.name, at)
    // A technician's move on an unassigned job makes it theirs.
    if (me.role === 'TECHNICIAN' && job.assignedTo === null) job.assignedTo = me.id
    return job
  }

  // ---- customer link ----

  private byToken(token: string): Job {
    const job = this.state.jobs.find((j) => j.publicToken === token)
    if (!job) throw new Problem(404, 'This link is not valid or has expired.')
    return job
  }

  private publicJob(token: string): PublicJob {
    const j = this.byToken(token)
    const v = this.vehicle(j.vehicleId)
    const quote = j.quoteVersion > 0 && !quoteEditable(j.status)
    const totals = this.totals(j)
    return {
      workshop: WORKSHOP,
      number: this.number(j),
      status: j.status,
      plate: v.plate,
      vehicle: `${v.make} ${v.model}`,
      complaint: j.complaint,
      checkedInAt: j.createdAt,
      quoteVisible: quote,
      quoteVersion: quote ? j.quoteVersion : 0,
      lines: quote ? j.lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitPriceSen: l.unitPriceSen, taxable: l.taxable, subtotalSen: lineSubtotal(l), taxSen: lineTax(l) })) : [],
      subtotalSen: quote ? totals.subtotalSen : 0,
      taxSen: quote ? totals.taxSen : 0,
      totalSen: quote ? totals.totalSen : 0,
      sstRatePercent: SST_RATE,
      canAnswer: j.status === 'QUOTED',
      timeline: j.events.map((e) => ({ status: e.to, at: e.at, by: e.by })),
      photos: this.state.photos.filter((p) => p.jobId === j.id).map((p) => ({ key: p.publicKey, stage: p.stage, caption: p.caption })),
    }
  }

  private answer(token: string, decision: Decision, seenVersion: number, note: string | undefined): PublicJob {
    const j = this.byToken(token)
    if (decision !== 'APPROVE' && decision !== 'DECLINE') throw new Problem(400, 'Some fields need fixing.', { decision: 'must not be null' })
    if (seenVersion !== j.quoteVersion) {
      throw new Problem(409, 'The workshop changed the quote after you opened it. Check the new quote and answer again.')
    }
    if (j.status === 'APPROVED' || j.status === 'DECLINED') throw new Problem(409, `This quote has already been answered (${j.status}).`)
    if (j.status !== 'QUOTED') throw new Problem(409, 'This quote is not waiting for an answer any more.')
    const to: JobStatus = decision === 'APPROVE' ? 'APPROVED' : 'DECLINED'
    const at = this.now().toISOString()
    j.events.push({ from: j.status, to, at, note: note?.trim() || null, by: 'CUSTOMER' })
    j.status = to
    if (to === 'APPROVED') this.takeForApproval(j, null, at)
    return this.publicJob(token)
  }

  // ---- views ----

  private list(mine?: number): JobSummary[] {
    return this.state.jobs
      .filter((j) => mine === undefined || j.assignedTo === mine)
      .sort((a, b) => b.id - a.id)
      .map((j) => {
        const v = this.vehicle(j.vehicleId)
        return { id: j.id, number: this.number(j), status: j.status, plate: v.plate, vehicle: `${v.make} ${v.model}`, customer: this.customer(j.customerId).name, complaint: j.complaint, createdAt: j.createdAt, assignedTo: this.assignee(j.assignedTo) }
      })
  }

  private view(j: Job): JobCard {
    const v = this.vehicle(j.vehicleId)
    const c = this.customer(j.customerId)
    return {
      id: j.id,
      number: this.number(j),
      status: j.status,
      next: NEXT[j.status],
      complaint: j.complaint,
      mileageKm: j.mileageKm,
      createdAt: j.createdAt,
      vehicle: { id: v.id, plate: v.plate, make: v.make, model: v.model, year: v.year },
      customer: { id: c.id, name: c.name, phone: c.phone },
      quoteVersion: j.quoteVersion,
      lines: j.lines.map((l) => ({
        ...l,
        subtotalSen: lineSubtotal(l),
        taxSen: lineTax(l),
        partSku: l.partId === null ? null : (this.state.parts.find((p) => p.id === l.partId)?.sku ?? null),
      })),
      ...this.totals(j),
      sstRatePercent: SST_RATE,
      publicToken: j.publicToken,
      events: j.events.map((e) => ({ ...e })),
      assignedTo: this.assignee(j.assignedTo),
    }
  }

  private totals(j: Job) {
    const subtotalSen = j.lines.reduce((s, l) => s + lineSubtotal(l), 0)
    const taxSen = j.lines.reduce((s, l) => s + lineTax(l), 0)
    return { subtotalSen, taxSen, totalSen: subtotalSen + taxSen }
  }

  private number(j: Job): string {
    const year = new Date(j.createdAt).toLocaleString('en-US', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric' })
    return `KK-${year}-${String(j.id).padStart(4, '0')}`
  }

  private find(id: number): Job {
    const job = this.state.jobs.find((j) => j.id === id)
    if (!job) throw new Problem(404, `There is no job card ${id}.`)
    return job
  }

  private vehicle(id: number): Vehicle {
    return this.state.vehicles.find((v) => v.id === id)!
  }

  private customer(id: number): Customer {
    return this.state.customers.find((c) => c.id === id)!
  }

  private addCustomer(input: CheckIn): Customer {
    const c = { id: ++this.state.seq, name: input.customerName, phone: input.phone }
    this.state.customers.push(c)
    return c
  }
}

function requireEditable(job: Job) {
  if (!quoteEditable(job.status)) {
    throw new Problem(
      409,
      `The quote can only be changed while the job is received or being inspected (now ${job.status}). Move it back to INSPECTING to redo the quote.`,
    )
  }
}

// ---- request checks (the same limits as the server's Requests) ----

function validCheckIn(b: Record<string, unknown>): CheckIn {
  const fields: Record<string, string> = {}
  const text = (k: string, max: number) => {
    const v = typeof b[k] === 'string' ? (b[k] as string) : ''
    if (!v.trim()) fields[k] = 'must not be blank'
    else if (v.length > max) fields[k] = `size must be between 0 and ${max}`
    return v
  }
  const int = (k: string, min: number, max: number) => {
    const v = b[k]
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'number' || !Number.isInteger(v)) fields[k] = 'must be a whole number'
    else if (v < min) fields[k] = `must be greater than or equal to ${min}`
    else if (v > max) fields[k] = `must be less than or equal to ${max}`
    return v as number
  }
  const out: CheckIn = {
    customerName: text('customerName', 100),
    phone: text('phone', 20),
    plate: text('plate', 12),
    make: text('make', 40),
    model: text('model', 40),
    year: int('year', 1950, 2100),
    mileageKm: int('mileageKm', 0, 2_000_000),
    complaint: text('complaint', 1000),
  }
  if (!fields.phone && !/^0[0-9]{1,2}-?[0-9]{7,8}$/.test(out.phone)) fields.phone = 'use a Malaysian phone number like 012-3456789'
  if (!fields.plate && !/^[A-Za-z0-9 ]{2,12}$/.test(out.plate)) fields.plate = 'letters, digits and spaces only (2-12)'
  if (Object.keys(fields).length) throw new Problem(400, 'Some fields need fixing.', fields)
  return out
}

function validLine(b: Record<string, unknown>): NewLine {
  const fields: Record<string, string> = {}
  const kind = b.kind
  if (kind !== 'LABOUR' && kind !== 'PART') fields.kind = 'must not be null'
  const description = typeof b.description === 'string' ? b.description : ''
  if (!description.trim()) fields.description = 'must not be blank'
  else if (description.length > 200) fields.description = 'size must be between 0 and 200'
  const quantity = Number(b.quantity)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) fields.quantity = 'must be between 1 and 999'
  const unitPriceSen = Number(b.unitPriceSen)
  if (!Number.isInteger(unitPriceSen) || unitPriceSen < 0 || unitPriceSen > 10_000_000) fields.unitPriceSen = 'must be between 0 and 10000000'
  const partId = b.partId
  if (partId !== undefined && partId !== null && (!Number.isInteger(partId) || (partId as number) < 1)) fields.partId = 'must be greater than or equal to 1'
  if (Object.keys(fields).length) throw new Problem(400, 'Some fields need fixing.', fields)
  return { kind: kind as LineKind, description, quantity, unitPriceSen, taxable: b.taxable === true, ...(typeof partId === 'number' ? { partId } : {}) }
}

const asPart = ({ retiredAt, ...p }: DemoPart): Part => ({
  ...p,
  low: p.onHand <= p.reorderLevel,
  retired: retiredAt != null,
  retiredAt: retiredAt ?? null,
})

function wholeNumber(b: Record<string, unknown>, k: string, min: number, max: number): number {
  const v = b[k]
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Problem(400, 'Some fields need fixing.', { [k]: 'must be a whole number' })
  if (v < min) throw new Problem(400, 'Some fields need fixing.', { [k]: `must be greater than or equal to ${min}` })
  if (v > max) throw new Problem(400, 'Some fields need fixing.', { [k]: `must be less than or equal to ${max}` })
  return v
}

/** The same limits as the server's PartEditRequest (name trimmed, like the server). */
function validPartEdit(b: Record<string, unknown>): Pick<DemoPart, 'name' | 'unitPriceSen' | 'reorderLevel'> {
  const { name, unitPriceSen, reorderLevel } = validPart({ ...b, sku: 'EDIT', onHand: 0 })
  return { name: name.trim(), unitPriceSen, reorderLevel }
}

/** The same limits as the server's PartRequest. */
function validPart(b: Record<string, unknown>): Omit<DemoPart, 'id'> {
  const fields: Record<string, string> = {}
  const sku = typeof b.sku === 'string' ? b.sku : ''
  const name = typeof b.name === 'string' ? b.name : ''
  if (!sku.trim()) fields.sku = 'must not be blank'
  else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,29}$/.test(sku)) fields.sku = '1-30 letters, digits, dots, dashes or slashes'
  if (!name.trim()) fields.name = 'must not be blank'
  else if (name.length > 200) fields.name = 'size must be between 0 and 200'
  const num = (k: string, min: number, max: number) => {
    const v = b[k]
    if (typeof v !== 'number' || !Number.isInteger(v)) fields[k] = 'must be a whole number'
    else if (v < min) fields[k] = `must be greater than or equal to ${min}`
    else if (v > max) fields[k] = `must be less than or equal to ${max}`
    return v as number
  }
  const out = { sku, name, unitPriceSen: num('unitPriceSen', 0, 10_000_000), onHand: num('onHand', 0, 99_999), reorderLevel: num('reorderLevel', 0, 99_999) }
  if (Object.keys(fields).length) throw new Problem(400, 'Some fields need fixing.', fields)
  return out
}

/** The bytes of a base64 data: URL, or null. */
export function dataUrlBytes(url: string): Uint8Array<ArrayBuffer> | null {
  const m = /^data:[^;,]*;base64,([A-Za-z0-9+/=]*)$/.exec(url)
  if (!m) return null
  try {
    const raw = atob(m[1])
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** Width and height from a PNG or JPEG header; null for anything else (as the server refuses it). */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (b.length >= 24 && png.every((v, i) => b[i] === v)) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const width = view.getUint32(16)
    const height = view.getUint32(20)
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]
      const len = (b[i + 2] << 8) | b[i + 3]
      // SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC): the frame header with the size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = (b[i + 5] << 8) | b[i + 6]
        const width = (b[i + 7] << 8) | b[i + 8]
        return width > 0 && height > 0 ? { width, height } : null
      }
      if (len < 2) return null
      i += 2 + len
    }
  }
  return null
}
