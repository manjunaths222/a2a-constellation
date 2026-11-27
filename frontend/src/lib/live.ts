// Connection to the local relay (live mode). Everything degrades to replay
// when the backend is not running, so the UI always works at $0.
import { player } from './store'
import type { Recording } from './types'

let source: EventSource | null = null

export async function probeLive(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { signal: AbortSignal.timeout(1500) })
    const ok = r.ok && (await r.json()).ok === true
    player.setLiveAvailable(ok)
    return ok
  } catch {
    player.setLiveAvailable(false)
    return false
  }
}

export function connectLive(): void {
  source?.close()
  source = new EventSource('/stream')
  source.onmessage = (m) => {
    const e = JSON.parse(m.data)
    if (e.type === 'hello') {
      player.goLive(e.teams.map((t: any) => t.key), e.cards ?? {})
      return
    }
    player.ingest(e)
  }
  source.onerror = () => {
    // EventSource retries on its own; just reflect availability.
    probeLive()
  }
}

export function disconnectLive(): void {
  source?.close()
  source = null
}

async function post(path: string, body?: unknown) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(`${path} → ${r.status}`)
  return r.json()
}

export const api = {
  run: (b: { prompt: string; qaFailOnce: boolean; askHuman: boolean; brain: string }) => post('/api/run', b),
  reply: (answer: string) => post('/api/reply', { answer }),
  join: (team: string) => post(`/api/teams/${team}/join`),
  leave: (team: string) => post(`/api/teams/${team}/leave`),
  runs: async () => (await fetch('/api/runs')).json() as Promise<{ id: string; prompt: string; events: number }[]>,
  recording: async (id: string) => (await fetch(`/api/runs/${id}`)).json() as Promise<Recording>,
}

export async function loadBundledReplay(): Promise<Recording> {
  const r = await fetch('/replays/dark-mode.json')
  return r.json()
}
