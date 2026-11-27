export type TeamKey = 'human' | 'product' | 'engineering' | 'qa' | 'security'

export interface TraceEvent {
  seq?: number
  type: string
  run: string | null
  ts: number
  team?: string
  frm?: string
  to?: string | null
  [k: string]: any
}

export interface Artifact {
  id: string
  name: string
  text: string
  data?: any
  path: string[] // teams it travelled through, origin first
  ts: number
}

export interface AgentState {
  busy: boolean
  note: string
  lastTs: number
}

export type RunPhase = 'idle' | 'running' | 'waiting' | 'completed' | 'failed' | 'canceled'

export interface Derived {
  online: Record<string, boolean>
  joining: Record<string, boolean>
  cards: Record<string, any>
  agents: Record<string, AgentState>
  leadState: Record<string, { state: string; text: string; ts: number }>
  verdict: { round: number; verdict: 'pass' | 'fail'; defect?: string } | null
  lanes: Record<string, { count: number; lastTs: number }>
  artifacts: Artifact[]
  wire: TraceEvent[]
  internal: TraceEvent[]
  stats: { a2a: number; internal: number; tokens: number; usd: number; est: number; discover: number }
  ask: { question: string; options: string[]; frm: string; ts: number } | null
  answer: string | null
  run: { id: string | null; prompt: string; phase: RunPhase; start: number; end: number; brain: string }
  narration: { text: string; tone: string; ts: number; key: number }
  lastTs: number
}

export interface Recording {
  id: string
  prompt: string
  config: Record<string, any>
  cards: Record<string, any>
  events: TraceEvent[]
}
