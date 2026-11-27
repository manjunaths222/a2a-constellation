// Event store + player. The whole UI is a pure function of the trace:
// state = events.reduce(reduce, initial). Animations are side effects fired
// only when an event is applied in real time (never when seeking).
import { useSyncExternalStore } from 'react'
import { narrate } from './narrate'
import { laneKey } from './layout'
import type { Derived, Recording, TraceEvent } from './types'

export function initial(online: string[] = ['product', 'engineering', 'qa'], cards: Record<string, any> = {}): Derived {
  return {
    online: Object.fromEntries(['human', ...online].map((k) => [k, true])),
    joining: {},
    cards,
    agents: {},
    leadState: {},
    verdict: null,
    lanes: {},
    artifacts: [],
    wire: [],
    internal: [],
    stats: { a2a: 0, internal: 0, tokens: 0, usd: 0, est: 0, discover: 0 },
    ask: null,
    answer: null,
    run: { id: null, prompt: '', phase: 'idle', start: 0, end: 0, brain: 'mock' },
    narration: { text: 'Press Run. Four teams, three frameworks, one protocol between them.', tone: 'muted', ts: 0, key: 0 },
    lastTs: 0,
  }
}

const WIRE_TYPES = new Set(['a2a.request', 'a2a.event', 'a2a.discover', 'human.ask', 'human.reply', 'team.online', 'team.offline', 'run.start', 'run.end'])

export function reduce(s: Derived, e: TraceEvent): Derived {
  const n: Derived = { ...s, lastTs: e.ts }
  const said = narrate(e)
  if (said) n.narration = { ...said, ts: e.ts, key: s.narration.key + 1 }
  if (WIRE_TYPES.has(e.type)) n.wire = [...s.wire, e]

  switch (e.type) {
    case 'run.start':
      n.run = { id: e.run, prompt: e.prompt, phase: 'running', start: e.ts, end: 0, brain: e.config?.brain ?? 'mock' }
      break
    case 'run.end':
      n.run = { ...s.run, phase: e.state === 'completed' ? 'completed' : e.state === 'canceled' ? 'canceled' : 'failed', end: e.ts }
      n.agents = Object.fromEntries(Object.entries(s.agents).map(([k, v]) => [k, { ...v, busy: false }]))
      break
    case 'team.joining':
      n.joining = { ...s.joining, [e.team!]: true }
      break
    case 'team.online':
      n.online = { ...s.online, [e.team!]: true }
      n.joining = { ...s.joining, [e.team!]: false }
      n.cards = { ...s.cards, [e.team!]: e.card }
      break
    case 'team.offline':
      n.online = { ...s.online, [e.team!]: false }
      break
    case 'agent.state': {
      const k = `${e.team}:${e.agent}`
      n.agents = { ...s.agents, [k]: { busy: e.state === 'busy', note: e.note ?? '', lastTs: e.ts } }
      break
    }
    case 'internal.msg':
      n.internal = [...s.internal, e]
      n.stats = { ...s.stats, internal: s.stats.internal + 1 }
      break
    case 'cost':
      n.stats = {
        ...s.stats,
        tokens: s.stats.tokens + (e.tokensIn ?? 0) + (e.tokensOut ?? 0),
        usd: s.stats.usd + (e.usd ?? 0),
        est: s.stats.est + (e.estHaikuUsd ?? 0),
      }
      break
    case 'a2a.discover':
      n.stats = { ...s.stats, discover: s.stats.discover + 1 }
      break
    case 'a2a.request': {
      const k = laneKey(e.frm!, e.to!)
      n.lanes = { ...s.lanes, [k]: { count: (s.lanes[k]?.count ?? 0) + 1, lastTs: e.ts } }
      n.stats = { ...s.stats, a2a: s.stats.a2a + 1 }
      if (e.frm === 'human' && s.run.phase === 'waiting') n.run = { ...s.run, phase: 'running' }
      break
    }
    case 'a2a.event': {
      const k = laneKey(e.frm!, e.to!)
      n.lanes = { ...s.lanes, [k]: { count: (s.lanes[k]?.count ?? 0) + 1, lastTs: e.ts } }
      n.stats = { ...s.stats, a2a: s.stats.a2a + 1 }
      if (e.state) n.leadState = { ...s.leadState, [e.frm!]: { state: e.state, text: e.text ?? '', ts: e.ts } }
      if (e.kind === 'artifact_update' && e.artifact) {
        const a = e.artifact
        if (a.name === 'test-report.json' && e.frm === 'qa' && a.data?.verdict) {
          n.verdict = { round: a.data.round, verdict: a.data.verdict, defect: a.data.defects?.[0] }
        }
        const existing = s.artifacts.find((x) => x.name === a.name && x.text === a.text)
        if (existing) {
          const path = existing.path.includes(e.to!) ? existing.path : [...existing.path, e.to!]
          n.artifacts = s.artifacts.map((x) => (x === existing ? { ...x, path, ts: e.ts } : x))
        } else {
          n.artifacts = [...s.artifacts, { id: `${a.name}-${e.seq ?? e.ts}`, name: a.name, text: a.text, data: a.data, path: [e.frm!, e.to!], ts: e.ts }]
        }
      }
      break
    }
    case 'human.ask':
      n.ask = { question: e.question, options: e.options ?? [], frm: e.frm ?? 'product', ts: e.ts }
      n.run = { ...s.run, phase: 'waiting' }
      break
    case 'human.reply':
      n.ask = null
      n.answer = e.answer
      n.run = { ...s.run, phase: 'running' }
      break
  }
  return n
}

// ------------------------------------------------------------------ player

type Fx = (e: TraceEvent, s: Derived) => void

export type Mode = 'replay' | 'live'

interface Snapshot {
  state: Derived
  mode: Mode
  playing: boolean
  speed: number
  cursor: number
  total: number
  clock: number
  duration: number
  liveAvailable: boolean
  recording: Recording | null
}

const MIN_GAP = 45
const MAX_GAP = 1500

class Player {
  events: TraceEvent[] = []
  times: number[] = []
  base: Derived = initial()
  snap: Snapshot = {
    state: initial(), mode: 'replay', playing: false, speed: 1, cursor: 0, total: 0,
    clock: 0, duration: 0, liveAvailable: false, recording: null,
  }
  private subs = new Set<() => void>()
  private fx = new Set<Fx>()
  private raf = 0
  private last = 0

  subscribe = (cb: () => void) => {
    this.subs.add(cb)
    return () => this.subs.delete(cb)
  }
  get = () => this.snap
  onFx(cb: Fx) {
    this.fx.add(cb)
    return () => this.fx.delete(cb)
  }
  private set(p: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...p }
    this.subs.forEach((f) => f())
  }

  // --- replay
  load(rec: Recording) {
    this.pause()
    const evs = [...rec.events].sort((a, b) => a.ts - b.ts || (a.seq ?? 0) - (b.seq ?? 0))
    const joinedInRun = new Set(evs.filter((e) => e.type === 'team.online').map((e) => e.team))
    const online = Object.keys(rec.cards).filter((k) => !joinedInRun.has(k))
    const cards = Object.fromEntries(Object.entries(rec.cards).filter(([k]) => online.includes(k)))
    this.base = initial(online, cards)
    this.events = evs
    this.times = []
    let t = 0
    evs.forEach((e, i) => {
      if (i > 0) {
        const gap = e.ts - evs[i - 1].ts
        const prev = evs[i - 1].type
        // Give the human time to read the question, and the join time to land.
        const hold = prev === 'human.ask' ? 3800 : prev === 'team.online' ? 1200 : 0
        t += Math.max(MIN_GAP, Math.min(MAX_GAP, gap), hold)
      }
      this.times.push(t)
    })
    this.set({ mode: 'replay', recording: rec, state: this.base, cursor: 0, total: evs.length, clock: -600, duration: t, playing: false })
  }

  play() {
    if (this.snap.mode !== 'replay') return
    if (this.snap.cursor >= this.events.length) this.seek(0)
    this.set({ playing: true })
    this.last = performance.now()
    cancelAnimationFrame(this.raf)
    const tick = (now: number) => {
      const dt = Math.min(100, now - this.last)
      this.last = now
      let clock = this.snap.clock + dt * this.snap.speed
      let { state, cursor } = this.snap
      const fired: TraceEvent[] = []
      while (cursor < this.events.length && this.times[cursor] <= clock) {
        const e = this.events[cursor++]
        state = reduce(state, e)
        fired.push(e)
      }
      const done = cursor >= this.events.length
      if (done) clock = this.snap.duration
      this.set({ clock, state, cursor, playing: !done })
      fired.forEach((e) => this.fx.forEach((f) => f(e, state)))
      if (!done) this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
  }

  pause() {
    cancelAnimationFrame(this.raf)
    if (this.snap.playing) this.set({ playing: false })
  }

  toggle() {
    this.snap.playing ? this.pause() : this.play()
  }

  seek(index: number) {
    const i = Math.max(0, Math.min(this.events.length, index))
    let s = this.base
    for (let k = 0; k < i; k++) s = reduce(s, this.events[k])
    this.set({ state: s, cursor: i, clock: i === 0 ? -600 : this.times[i - 1] })
  }

  seekTime(ms: number) {
    let i = 0
    while (i < this.times.length && this.times[i] <= ms) i++
    this.seek(i)
    this.set({ clock: ms })
  }

  /** Replay: skip the remaining wait so the next event of `type` fires on the next frame. */
  jumpToNext(type: string) {
    if (this.snap.mode !== 'replay') return
    const i = this.events.findIndex((e, k) => k >= this.snap.cursor && e.type === type)
    if (i < 0) return
    this.set({ clock: Math.max(this.snap.clock, this.times[i]) })
    if (!this.snap.playing) this.play()
  }

  setSpeed(speed: number) {
    this.set({ speed })
  }

  // --- live
  goLive(online: string[], cards: Record<string, any>) {
    this.pause()
    this.base = initial(online, cards)
    this.events = []
    this.times = []
    this.set({ mode: 'live', recording: null, state: this.base, cursor: 0, total: 0, clock: 0, duration: 0, playing: false })
  }

  setLiveAvailable(v: boolean) {
    this.set({ liveAvailable: v })
  }

  ingest(e: TraceEvent) {
    if (this.snap.mode !== 'live') return
    if (e.type === 'run.start') {
      // New run: keep the team roster, reset everything else.
      const s = this.snap.state
      const online = Object.keys(s.online).filter((k) => s.online[k] && k !== 'human')
      this.base = initial(online, s.cards)
      this.events = []
      this.snap = { ...this.snap, state: this.base }
    }
    this.events.push(e)
    const t0 = this.events[0].ts
    this.times.push(e.ts - t0)
    const state = reduce(this.snap.state, e)
    this.set({ state, cursor: this.events.length, total: this.events.length, clock: e.ts - t0, duration: e.ts - t0 })
    this.fx.forEach((f) => f(e, state))
  }
}

export const player = new Player()

export function usePlayer<T>(sel: (s: Snapshot) => T): T {
  return useSyncExternalStore(player.subscribe, () => sel(player.get()))
}
