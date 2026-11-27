import { AnimatePresence, animate, motion, useMotionValue, useTransform } from 'framer-motion'
import { useEffect, useState } from 'react'
import { api } from '../lib/live'
import { TEAMS } from '../lib/layout'
import { player, usePlayer } from '../lib/store'

// ------------------------------------------------------------------ numbers

export function Num({ value, format = (v: number) => Math.round(v).toLocaleString() }: { value: number; format?: (v: number) => string }) {
  const mv = useMotionValue(value)
  const text = useTransform(mv, format)
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.6, ease: 'easeOut' })
    return c.stop
  }, [value, mv])
  return <motion.span>{text}</motion.span>
}

// ------------------------------------------------------------------ top bar

export interface LiveConfig {
  prompt: string
  brain: 'mock' | 'ollama' | 'anthropic'
  qaFailOnce: boolean
  askHuman: boolean
}

export function TopBar({ cfg, setCfg, onRun, onMode }: {
  cfg: LiveConfig
  setCfg: (c: LiveConfig) => void
  onRun: () => void
  onMode: (m: 'replay' | 'live') => void
}) {
  const mode = usePlayer((p) => p.mode)
  const liveAvailable = usePlayer((p) => p.liveAvailable)
  const phase = usePlayer((p) => p.state.run.phase)
  const recPrompt = usePlayer((p) => p.recording?.prompt)
  const secOnline = usePlayer((p) => !!p.state.online.security)
  const secJoining = usePlayer((p) => !!p.state.joining.security)
  const playing = usePlayer((p) => p.playing)
  const busy = phase === 'running' || phase === 'waiting' || playing

  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 40 40" className="brand-mark" aria-hidden>
          <path d="M6 28 Q20 2 34 28" />
          <circle cx="6" cy="28" r="4.5" fill="#a78bfa" />
          <circle cx="34" cy="28" r="4.5" fill="#34d399" />
          <circle cx="20" cy="13" r="3.2" fill="#fbbf24" />
        </svg>
        <div>
          <div className="brand-title">A2A Constellation</div>
          <div className="brand-sub">multi-agent teams · one protocol between them</div>
        </div>
      </div>

      <div className="prompt-wrap">
        <span className="prompt-label">REQUEST</span>
        <input
          className="prompt"
          value={mode === 'replay' ? recPrompt ?? cfg.prompt : cfg.prompt}
          readOnly={mode === 'replay'}
          onChange={(e) => setCfg({ ...cfg, prompt: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && !busy && onRun()}
          aria-label="Feature request"
        />
        <button className={`run-btn ${busy ? 'busy' : ''}`} onClick={onRun} disabled={mode === 'live' && phase === 'waiting'}>
          <span className="shine" />
          {mode === 'replay' ? (playing ? '❚❚ Pause' : '▶ Play replay') : busy ? '↻ Restart run' : '▶ Run live'}
        </button>
      </div>

      <div className="controls">
        <div className="seg" role="tablist" aria-label="Mode">
          <button className={mode === 'replay' ? 'on' : ''} onClick={() => onMode('replay')}>
            Replay <em>$0</em>
          </button>
          <button
            className={mode === 'live' ? 'on' : ''}
            onClick={() => onMode('live')}
            disabled={!liveAvailable}
            title={liveAvailable ? 'Drive the real A2A servers' : 'Start the backend (./run.sh) to go live'}
          >
            <span className={`dot ${liveAvailable ? 'ok' : ''}`} /> Live
          </button>
        </div>

        <AnimatePresence>
          {mode === 'live' && (
            <motion.div className="live-opts" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }}>
              <select
                className="brain"
                value={cfg.brain}
                onChange={(e) => setCfg({ ...cfg, brain: e.target.value as LiveConfig['brain'] })}
                aria-label="Agent brain"
                title="What powers each agent's thinking. Framework graphs run the same either way."
              >
                <option value="mock">Brain: Mock · $0</option>
                <option value="ollama">Brain: Ollama · $0</option>
                <option value="anthropic">Brain: Haiku 5.5 · ¢</option>
              </select>
              <Toggle label="QA fails once" on={cfg.qaFailOnce} set={(v) => setCfg({ ...cfg, qaFailOnce: v })} />
              <Toggle label="Ask human" on={cfg.askHuman} set={(v) => setCfg({ ...cfg, askHuman: v })} />
              <button
                className={`join-btn ${secOnline ? 'leave' : ''}`}
                disabled={secJoining}
                onClick={() => (secOnline ? api.leave('security') : api.join('security')).catch(() => {})}
                style={{ ['--c' as any]: TEAMS.security.color }}
              >
                {secJoining ? 'Booting…' : secOnline ? '− Security' : '+ Security team'}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </header>
  )
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button className={`toggle ${on ? 'on' : ''}`} onClick={() => set(!on)} role="switch" aria-checked={on}>
      <span className="knob" />
      {label}
    </button>
  )
}

// ------------------------------------------------------------------ HUD

const PHASE: Record<string, [string, string]> = {
  idle: ['Standing by', '#94a3b8'],
  running: ['Agents working', '#38bdf8'],
  waiting: ['Waiting on you', '#fbbf24'],
  completed: ['Shipped', '#4ade80'],
  failed: ['Failed', '#f87171'],
  canceled: ['Canceled', '#94a3b8'],
}

export function Hud() {
  const s = usePlayer((p) => p.state)
  const mode = usePlayer((p) => p.mode)
  const [label, color] = PHASE[s.run.phase]
  const elapsed = s.run.start ? ((s.run.end || s.lastTs) - s.run.start) / 1000 : 0
  const brain = s.run.brain === 'anthropic' ? 'Haiku 5.5' : s.run.brain === 'ollama' ? 'Ollama' : 'Mock'
  return (
    <>
      <div className="hud-left">
        <div className="phase" style={{ ['--c' as any]: color }}>
          <span className="pulse" />
          {label}
        </div>
        <div className="hud-meta">
          {mode === 'replay' ? 'Recorded trace · replayed deterministically' : 'Live · real A2A servers on :8701–8704'}
          {s.run.id && <> · run {s.run.id.slice(-9)}</>}
        </div>
      </div>
      <div className="hud-right">
        <Stat label="elapsed" value={<Num value={elapsed} format={(v) => `${v.toFixed(1)}s`} />} />
        <Stat label="A2A messages" value={<Num value={s.stats.a2a} />} accent="#67e8f9" />
        <Stat label="inside teams" value={<Num value={s.stats.internal} />} />
        <Stat label="tokens" value={<Num value={s.stats.tokens} />} />
        <Stat
          label={`cost · ${brain}`}
          value={<Num value={s.stats.usd} format={(v) => `$${v.toFixed(4)}`} />}
          sub={s.stats.est > 0 && s.run.brain !== 'anthropic' ? <>on Haiku ≈ <Num value={s.stats.est} format={(v) => `$${v.toFixed(4)}`} /></> : undefined}
          accent="#4ade80"
        />
      </div>
    </>
  )
}

function Stat({ label, value, sub, accent }: { label: string; value: React.ReactNode; sub?: React.ReactNode; accent?: string }) {
  return (
    <div className="stat" style={{ ['--c' as any]: accent ?? '#e2e8f0' }}>
      <div className="stat-v">{value}</div>
      <div className="stat-l">{label}</div>
      {sub && <div className="stat-s">{sub}</div>}
    </div>
  )
}

// ------------------------------------------------------------------ narration

const TONE: Record<string, string> = {
  human: '#fbbf24', ask: '#fbbf24', discover: '#67e8f9', pass: '#4ade80', fail: '#f87171', muted: '#94a3b8',
  product: TEAMS.product.color, engineering: TEAMS.engineering.color, qa: TEAMS.qa.color, security: TEAMS.security.color, a2a: '#c4b5fd',
}

export function Narration() {
  const n = usePlayer((p) => p.state.narration)
  return (
    <div className="narration" aria-live="polite">
      <AnimatePresence mode="popLayout">
        <motion.div
          key={n.key}
          className="narration-line"
          style={{ ['--c' as any]: TONE[n.tone] ?? '#c4b5fd' }}
          initial={{ opacity: 0, y: 18, filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -14, filter: 'blur(6px)' }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          {n.text}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

// ------------------------------------------------------------------ welcome hint

export function useClock() {
  const [, set] = useState(0)
  useEffect(() => {
    const id = setInterval(() => set((x) => x + 1), 1000)
    return () => clearInterval(id)
  }, [])
}

export { player }
