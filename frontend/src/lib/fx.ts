// Canvas FX engine + director camera + background energy.
// Every effect is triggered by a real trace event (see `onEvent`).
import { H, TEAMS, W, agentPos, lanePoint, teamOf } from './layout'
import { player } from './store'
import type { TraceEvent } from './types'

// ------------------------------------------------------------- shared state

export const camera = { x: W / 2, y: H / 2, k: 1, tx: W / 2, ty: H / 2, tk: 1, director: true, lastFocus: 0 }

export const bg = {
  energy: 0,
  tint: [0.35, 0.3, 0.95] as [number, number, number],
  target: [0.35, 0.3, 0.95] as [number, number, number],
  flashUntil: 0,
}

const TINT = {
  idle: [0.35, 0.3, 0.95],
  ask: [1.0, 0.62, 0.12],
  done: [0.15, 0.95, 0.6],
  fail: [1.0, 0.25, 0.35],
} as const

type Pt = { x: number; y: number }

interface Packet { a: string; b: string; t0: number; dur: number; color: string; label?: string; size: number; doc?: boolean; trail: Pt[]; landed?: boolean }
interface Spark { p: Pt; q: Pt; t0: number; dur: number; color: string }
interface Ring { x: number; y: number; t0: number; dur: number; r0: number; r1: number; color: string; w: number }
interface Particle { x: number; y: number; vx: number; vy: number; t0: number; life: number; color: string; size: number; g: number; spin?: number; rect?: boolean }
interface Floater { x: number; y: number; text: string; t0: number; dur: number; color: string }
interface Beam { a: string; b: string; t0: number; dur: number; color: string }

const packets: Packet[] = []
const sparks: Spark[] = []
const rings: Ring[] = []
const parts: Particle[] = []
const floaters: Floater[] = []
const beams: Beam[] = []

const svgTargets = new Set<SVGGElement>()
export function registerCameraTarget(g: SVGGElement | null) {
  if (g) svgTargets.add(g)
}

const now = () => performance.now()
const spd = () => Math.max(0.35, Math.min(3, player.get().speed))
const colorOf = (k?: string | null) => teamOf(k)?.color ?? '#e2e8f0'
const STATE_COLOR: Record<string, string> = {
  'input-required': '#fbbf24', completed: '#4ade80', failed: '#f87171', submitted: '#94a3b8',
}

// ------------------------------------------------------------- spawners

function packet(a: string, b: string, color: string, opts: Partial<Packet> = {}) {
  if (!teamOf(a) || !teamOf(b)) return
  packets.push({ a, b, t0: now(), dur: 1150 / spd(), color, size: 7, trail: [], ...opts })
}

function ring(x: number, y: number, color: string, r1 = 60, dur = 900, w = 2, r0 = 4) {
  rings.push({ x, y, t0: now(), dur: dur / spd(), r0, r1, color, w })
}

function burst(x: number, y: number, color: string, n = 26, speed = 2.6, opts: Partial<Particle> = {}) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const v = speed * (0.4 + Math.random())
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0: now(), life: 700 + Math.random() * 700, color, size: 1.2 + Math.random() * 2.2, g: 0, ...opts })
  }
}

function implode(x: number, y: number, color: string, n = 70, radius = 260) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const r = radius * (0.6 + Math.random() * 0.6)
    const life = 900 + Math.random() * 500
    parts.push({
      x: x + Math.cos(a) * r, y: y + Math.sin(a) * r,
      vx: (-Math.cos(a) * r) / (life / 16.7), vy: (-Math.sin(a) * r) / (life / 16.7),
      t0: now(), life, color, size: 1 + Math.random() * 2, g: 0,
    })
  }
}

function confetti(x: number, y: number) {
  const palette = ['#a78bfa', '#38bdf8', '#34d399', '#fb7185', '#fbbf24', '#f0abfc']
  for (let i = 0; i < 90; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2
    const v = 5 + Math.random() * 7
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0: now(), life: 1800 + Math.random() * 1400,
      color: palette[i % palette.length], size: 3 + Math.random() * 3, g: 0.12, spin: Math.random() * 10, rect: true,
    })
  }
}

function floater(x: number, y: number, text: string, color: string, dur = 1800) {
  floaters.push({ x, y, text, t0: now(), dur: dur / spd(), color })
}

function focus(x: number, y: number, k: number, force = false) {
  if (!camera.director) return
  const t = now()
  if (!force && t - camera.lastFocus < 650 / spd()) return
  camera.lastFocus = t
  camera.tx = x
  camera.ty = y
  camera.tk = k
}

function focusTeam(team: string, k = 1.32, force = false) {
  const m = teamOf(team)
  if (m) focus(m.x, m.y, k, force)
}

function focusLane(a: string, b: string) {
  const p = teamOf(a)
  const q = teamOf(b)
  if (p && q) focus((p.x + q.x) / 2, (p.y + q.y) / 2, Math.min(1.18, 1100 / Math.hypot(q.x - p.x, q.y - p.y + 1)), true)
}

export function overview() {
  camera.tx = W / 2
  camera.ty = H / 2
  camera.tk = 1
}

// ------------------------------------------------------------- event → fx

export function onEvent(e: TraceEvent) {
  switch (e.type) {
    case 'run.start':
      bg.target = [...TINT.idle]
      ring(TEAMS.human.x, TEAMS.human.y, TEAMS.human.color, 120, 1200, 3)
      burst(TEAMS.human.x, TEAMS.human.y, TEAMS.human.color, 30, 3)
      break
    case 'a2a.request':
      packet(e.frm!, e.to!, colorOf(e.frm), { label: e.label, size: 8 })
      bg.energy = Math.min(1, bg.energy + 0.55)
      focusLane(e.frm!, e.to!)
      break
    case 'a2a.event': {
      if (e.kind === 'artifact_update') {
        packet(e.frm!, e.to!, '#f8fafc', { label: e.artifact?.name, doc: true, size: 6, dur: 1400 / spd() })
        const verdict = e.artifact?.data?.verdict
        if (e.frm === 'qa' && verdict === 'fail') {
          const q = TEAMS.qa
          ring(q.x, q.y, '#f87171', 190, 1100, 4)
          burst(q.x, q.y, '#f87171', 40, 3.6)
          bg.flashUntil = now() + 900
          bg.target = [...TINT.fail]
          setTimeout(() => (bg.target = [...TINT.idle]), 1300 / spd())
          floater(q.x, q.y - q.r - 70, `✕ round ${e.artifact.data.round} failed`, '#fca5a5', 2200)
        }
        if (e.frm === 'qa' && verdict === 'pass') {
          const q = TEAMS.qa
          ring(q.x, q.y, '#4ade80', 190, 1100, 4)
          burst(q.x, q.y, '#4ade80', 34, 3.2)
          floater(q.x, q.y - q.r - 70, `✓ round ${e.artifact.data.round} passed`, '#86efac', 2200)
        }
      } else {
        const c = STATE_COLOR[e.state] ?? colorOf(e.frm)
        packet(e.frm!, e.to!, c, { size: e.state === 'submitted' ? 3.5 : 5, dur: 950 / spd() })
        if (e.state === 'input-required') {
          const m = teamOf(e.frm)!
          ring(m.x, m.y, '#fbbf24', m.r + 50, 1200, 3)
        }
      }
      bg.energy = Math.min(1, bg.energy + 0.25)
      break
    }
    case 'a2a.discover': {
      const m = teamOf(e.frm)
      if (!m) break
      const c = e.to ? '#67e8f9' : '#64748b'
      for (let i = 0; i < 3; i++) setTimeout(() => ring(m.x, m.y, c, 520, 1500, 1.5, m.r * 0.6), (i * 220) / spd())
      if (e.to) {
        beams.push({ a: e.frm!, b: e.to, t0: now(), dur: 1600 / spd(), color: c })
        const t = teamOf(e.to)!
        setTimeout(() => {
          ring(t.x, t.y, c, t.r + 30, 800, 2.5, t.r)
          floater(t.x, t.y + t.r + 104, `card ✓ skill: ${e.skill}`, '#a5f3fc', 2000)
        }, 450 / spd())
      } else {
        floater(m.x, m.y + m.r + 104, `no team offers “${e.skill}” yet`, '#94a3b8', 2000)
      }
      break
    }
    case 'internal.msg': {
      const p = agentPos(e.team!, e.frm!)
      for (const to of String(e.to).split(', ')) {
        sparks.push({ p, q: agentPos(e.team!, to), t0: now(), dur: 650 / spd(), color: colorOf(e.team) })
      }
      focusTeam(e.team!)
      break
    }
    case 'agent.state':
      if (e.state === 'busy') {
        const p = agentPos(e.team!, e.agent)
        ring(p.x, p.y, colorOf(e.team), 34, 800, 1.5, 14)
      }
      break
    case 'team.joining': {
      const m = teamOf(e.team)!
      implode(m.x, m.y, m.color, 90, 300)
      focusTeam(e.team!, 1.25, true)
      break
    }
    case 'team.online': {
      const m = teamOf(e.team)!
      for (let i = 0; i < 3; i++) setTimeout(() => ring(m.x, m.y, m.color, 340 + i * 80, 1400, 3 - i * 0.7), i * 160)
      burst(m.x, m.y, m.color, 70, 4.5)
      bg.energy = 1
      floater(m.x, m.y - m.r - 70, 'Agent Card published', '#fecdd3', 2400)
      focusTeam(e.team!, 1.2, true)
      break
    }
    case 'human.ask': {
      bg.target = [...TINT.ask]
      const h = TEAMS.human
      const p = TEAMS.product
      ring(h.x, h.y, '#fbbf24', 160, 1500, 3)
      ring(p.x, p.y, '#fbbf24', p.r + 70, 1500, 3)
      focus((h.x + p.x) / 2, (h.y + p.y) / 2, 1.12, true)
      break
    }
    case 'human.reply': {
      bg.target = [...TINT.idle]
      const h = TEAMS.human
      ring(h.x, h.y, '#fbbf24', 110, 900, 3)
      burst(h.x, h.y, '#fde68a', 30, 3)
      break
    }
    case 'run.end':
      if (e.state === 'completed') {
        bg.target = [...TINT.done]
        bg.energy = 1
        for (const k of ['human', 'product', 'engineering', 'qa', 'security'] as const) {
          const m = TEAMS[k]
          ring(m.x, m.y, '#4ade80', m.r + 90, 1600, 3)
        }
        confetti(W / 2, H * 0.62)
        confetti(W * 0.25, H * 0.7)
        confetti(W * 0.75, H * 0.7)
        setTimeout(() => (bg.target = [...TINT.idle]), 5000)
      } else {
        bg.target = [...TINT.fail]
      }
      camera.lastFocus = 0
      focus(W / 2, H / 2, 1, true)
      break
  }
}

player.onFx((e) => onEvent(e))

// ------------------------------------------------------------- frame

let lastFrame = now()

export function frame(ctx: CanvasRenderingContext2D, cw: number, ch: number, dpr: number) {
  const t = now()
  const dt = Math.min(64, t - lastFrame) / 1000
  lastFrame = t

  // camera easing
  const ease = 1 - Math.exp(-dt * 2.6)
  camera.x += (camera.tx - camera.x) * ease
  camera.y += (camera.ty - camera.y) * ease
  camera.k += (camera.tk - camera.k) * ease
  const tr = `translate(${W / 2} ${H / 2}) scale(${camera.k}) translate(${-camera.x} ${-camera.y})`
  svgTargets.forEach((g) => (g.isConnected ? g.setAttribute('transform', tr) : svgTargets.delete(g)))

  // background easing
  bg.energy *= Math.exp(-dt * 1.4)
  for (let i = 0; i < 3; i++) bg.tint[i] += (bg.target[i] - bg.tint[i]) * (1 - Math.exp(-dt * 2))

  // map virtual coords → canvas pixels (matches SVG preserveAspectRatio="xMidYMid meet")
  const s = Math.min(cw / W, ch / H)
  const ox = (cw - W * s) / 2
  const oy = (ch - H * s) / 2
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, cw * dpr, ch * dpr)
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy)
  ctx.translate(W / 2, H / 2)
  ctx.scale(camera.k, camera.k)
  ctx.translate(-camera.x, -camera.y)
  ctx.globalCompositeOperation = 'lighter'

  drawBeams(ctx, t)
  drawRings(ctx, t)
  drawSparks(ctx, t)
  drawPackets(ctx, t)
  drawParticles(ctx, t, dt)
  ctx.globalCompositeOperation = 'source-over'
  drawFloaters(ctx, t)
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha = 1) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, hexA(color, alpha))
  g.addColorStop(0.35, hexA(color, alpha * 0.35))
  g.addColorStop(1, hexA(color, 0))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`
}

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

function drawPackets(ctx: CanvasRenderingContext2D, t: number) {
  for (let i = packets.length - 1; i >= 0; i--) {
    const p = packets[i]
    const raw = (t - p.t0) / p.dur
    if (raw >= 1 && !p.landed) {
      p.landed = true
      const m = teamOf(p.b)!
      ring(m.x, m.y, p.color, p.doc ? 70 : 52, 700, p.doc ? 2.5 : 2, 18)
      if (p.doc) burst(m.x, m.y, p.color, 14, 1.8)
    }
    if (raw > 1.35) {
      packets.splice(i, 1)
      continue
    }
    const k = easeInOut(Math.min(1, raw))
    const pos = lanePoint(p.a, p.b, k)
    if (raw <= 1) p.trail.push(pos)
    if (p.trail.length > 28 || (raw > 1 && p.trail.length)) p.trail.shift()

    // trail
    for (let j = 0; j < p.trail.length; j++) {
      const q = p.trail[j]
      const f = j / p.trail.length
      glow(ctx, q.x, q.y, p.size * (0.8 + f * 2.2), p.color, 0.18 * f)
    }
    if (raw > 1) continue
    glow(ctx, pos.x, pos.y, p.size * 6, p.color, 0.9)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(pos.x, pos.y, p.size * 0.55, 0, Math.PI * 2)
    ctx.fill()

    if (p.doc) {
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.translate(pos.x, pos.y - 26)
      ctx.rotate(Math.sin(t / 180) * 0.12)
      ctx.fillStyle = 'rgba(248,250,252,0.95)'
      ctx.beginPath()
      ctx.moveTo(-9, -12); ctx.lineTo(4, -12); ctx.lineTo(9, -7); ctx.lineTo(9, 12); ctx.lineTo(-9, 12); ctx.closePath()
      ctx.fill()
      ctx.fillStyle = 'rgba(15,23,42,0.55)'
      for (let l = 0; l < 4; l++) ctx.fillRect(-5, -5 + l * 4.2, l === 3 ? 6 : 10, 1.6)
      ctx.restore()
    }
    if (p.label) {
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.font = '600 13px "JetBrains Mono Variable", monospace'
      const w = ctx.measureText(p.label).width + 18
      const y = pos.y + (p.doc ? 30 : -24)
      ctx.globalAlpha = Math.min(1, raw * 6, (1 - raw) * 6)
      ctx.fillStyle = 'rgba(6,8,20,0.82)'
      roundRect(ctx, pos.x - w / 2, y - 12, w, 24, 12)
      ctx.fill()
      ctx.strokeStyle = hexA(p.color, 0.8)
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = '#f1f5f9'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(p.label, pos.x, y + 1)
      ctx.restore()
    }
  }
}

function drawSparks(ctx: CanvasRenderingContext2D, t: number) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]
    const k = (t - s.t0) / s.dur
    if (k > 1) {
      sparks.splice(i, 1)
      continue
    }
    const head = Math.min(1, k * 1.4)
    const tail = Math.max(0, k * 1.4 - 0.45)
    const hx = s.p.x + (s.q.x - s.p.x) * head
    const hy = s.p.y + (s.q.y - s.p.y) * head
    const tx = s.p.x + (s.q.x - s.p.x) * tail
    const ty = s.p.y + (s.q.y - s.p.y) * tail
    const g = ctx.createLinearGradient(tx, ty, hx, hy)
    g.addColorStop(0, hexA(s.color, 0))
    g.addColorStop(1, hexA(s.color, 0.95))
    ctx.strokeStyle = g
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(tx, ty)
    ctx.lineTo(hx, hy)
    ctx.stroke()
    glow(ctx, hx, hy, 9, s.color, 0.8 * (1 - k))
  }
}

function drawRings(ctx: CanvasRenderingContext2D, t: number) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i]
    const k = (t - r.t0) / r.dur
    if (k > 1) {
      rings.splice(i, 1)
      continue
    }
    if (k < 0) continue
    const e = 1 - Math.pow(1 - k, 3)
    ctx.strokeStyle = hexA(r.color, (1 - k) * 0.85)
    ctx.lineWidth = r.w * (1 - k * 0.6)
    ctx.beginPath()
    ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * e, 0, Math.PI * 2)
    ctx.stroke()
  }
}

function drawBeams(ctx: CanvasRenderingContext2D, t: number) {
  for (let i = beams.length - 1; i >= 0; i--) {
    const b = beams[i]
    const k = (t - b.t0) / b.dur
    if (k > 1) {
      beams.splice(i, 1)
      continue
    }
    const grow = Math.min(1, k * 2.2)
    ctx.setLineDash([3, 9])
    ctx.lineDashOffset = -t / 20
    ctx.strokeStyle = hexA(b.color, 0.9 * (1 - Math.max(0, k - 0.5) * 2))
    ctx.lineWidth = 2
    ctx.beginPath()
    for (let s = 0; s <= 40 * grow; s++) {
      const p = lanePoint(b.a, b.b, s / 40)
      s === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)
    }
    ctx.stroke()
    ctx.setLineDash([])
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, t: number, dt: number) {
  const f = dt * 60
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]
    const k = (t - p.t0) / p.life
    if (k > 1) {
      parts.splice(i, 1)
      continue
    }
    p.x += p.vx * f
    p.y += p.vy * f
    p.vy += p.g * f
    if (!p.rect) {
      p.vx *= Math.pow(0.97, f)
      p.vy *= Math.pow(0.97, f)
      glow(ctx, p.x, p.y, p.size * 3, p.color, 1 - k)
    } else {
      p.vx *= Math.pow(0.985, f)
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.translate(p.x, p.y)
      ctx.rotate((p.spin ?? 0) * k * 6)
      ctx.globalAlpha = 1 - k * k
      ctx.fillStyle = p.color
      ctx.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9)
      ctx.restore()
    }
  }
}

function drawFloaters(ctx: CanvasRenderingContext2D, t: number) {
  for (let i = floaters.length - 1; i >= 0; i--) {
    const fl = floaters[i]
    const k = (t - fl.t0) / fl.dur
    if (k > 1) {
      floaters.splice(i, 1)
      continue
    }
    ctx.save()
    ctx.globalAlpha = Math.min(1, k * 8, (1 - k) * 3)
    ctx.font = '600 15px "Space Grotesk Variable", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = fl.color
    ctx.shadowColor = fl.color
    ctx.shadowBlur = 12
    ctx.fillText(fl.text, fl.x, fl.y - k * 26)
    ctx.restore()
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export function clearFx() {
  packets.length = sparks.length = rings.length = parts.length = floaters.length = beams.length = 0
}
