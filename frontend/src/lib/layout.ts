// Virtual stage geometry. SVG and the FX canvas share this coordinate space.
import type { TeamKey } from './types'

export const W = 1600
export const H = 900

export interface TeamMeta {
  key: TeamKey
  name: string
  x: number
  y: number
  r: number
  color: string
  framework: string
  lead: string
  members: string[]
  glyph: string
}

export const TEAMS: Record<TeamKey, TeamMeta> = {
  human: {
    key: 'human', name: 'You', x: 150, y: 520, r: 54, color: '#fbbf24',
    framework: 'Human in the loop', lead: 'You', members: [], glyph: '◉',
  },
  product: {
    key: 'product', name: 'Product', x: 520, y: 330, r: 132, color: '#a78bfa',
    framework: 'LangGraph', lead: 'Product Manager', members: ['Usage Analyst', 'Research Analyst'], glyph: '◆',
  },
  engineering: {
    key: 'engineering', name: 'Engineering', x: 880, y: 590, r: 140, color: '#38bdf8',
    framework: 'CrewAI Flows', lead: 'Eng Manager', members: ['Tech Lead', 'Frontend Dev', 'Backend Dev'], glyph: '⬢',
  },
  qa: {
    key: 'qa', name: 'QA', x: 1300, y: 330, r: 136, color: '#34d399',
    framework: 'LlamaIndex Workflows', lead: 'QA Lead', members: ['UI Tester', 'API Tester', 'A11y Tester'], glyph: '▲',
  },
  security: {
    key: 'security', name: 'Security', x: 1310, y: 730, r: 112, color: '#fb7185',
    framework: 'Plain Python · no framework', lead: 'Security Lead', members: ['AppSec Reviewer'], glyph: '⬟',
  },
}

export const TEAM_ORDER: TeamKey[] = ['human', 'product', 'engineering', 'qa', 'security']

// The only cross-team links. A2A happens between leads, never between members.
export const LANES: [TeamKey, TeamKey][] = [
  ['human', 'product'],
  ['product', 'engineering'],
  ['engineering', 'qa'],
  ['engineering', 'security'],
]

export const laneKey = (a: string, b: string) => [a, b].sort().join('~')

export function teamOf(key: string | null | undefined): TeamMeta | undefined {
  return key ? TEAMS[key as TeamKey] : undefined
}

const ORBIT = 86

export function memberAngle(i: number, n: number): number {
  if (n === 1) return -Math.PI / 2
  if (n === 2) return i === 0 ? Math.PI * 1.08 : -Math.PI * 0.08
  return -Math.PI / 2 + (Math.PI * 2 * i) / n
}

export function agentPos(team: string, agent: string): { x: number; y: number } {
  const t = teamOf(team)
  if (!t) return { x: W / 2, y: H / 2 }
  const i = t.members.indexOf(agent)
  if (i < 0) return { x: t.x, y: t.y } // lead (or unknown) sits at the centre
  const a = memberAngle(i, t.members.length)
  const r = team === 'security' ? ORBIT - 12 : ORBIT
  return { x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r }
}

// Quadratic bezier lane between two team centres, bowed consistently.
export function lane(a: string, b: string) {
  const [p, q] = [teamOf(a)!, teamOf(b)!]
  const mx = (p.x + q.x) / 2
  const my = (p.y + q.y) / 2
  const dx = q.x - p.x
  const dy = q.y - p.y
  const len = Math.hypot(dx, dy)
  const bow = 0.16 * len
  const cx = mx - (dy / len) * bow
  const cy = my + (dx / len) * bow
  return { x1: p.x, y1: p.y, cx, cy, x2: q.x, y2: q.y, d: `M${p.x},${p.y} Q${cx},${cy} ${q.x},${q.y}` }
}

export function lanePoint(a: string, b: string, t: number) {
  // Always evaluate on the canonical (sorted) lane so both directions share one curve.
  const [s, e] = LANES.find(([x, y]) => (x === a && y === b) || (x === b && y === a)) ?? [a, b]
  const L = lane(s, e)
  const tt = s === a ? t : 1 - t
  const u = 1 - tt
  return {
    x: u * u * L.x1 + 2 * u * tt * L.cx + tt * tt * L.x2,
    y: u * u * L.y1 + 2 * u * tt * L.cy + tt * tt * L.y2,
  }
}
