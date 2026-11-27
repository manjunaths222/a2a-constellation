import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/live'
import { TEAMS, teamOf } from '../lib/layout'
import { player, usePlayer } from '../lib/store'
import type { Artifact } from '../lib/types'
import { highlight } from './WireLog'
import { Num } from './Chrome'

// ------------------------------------------------------------------ human in the loop

export function HumanModal() {
  const ask = usePlayer((p) => p.state.ask)
  const mode = usePlayer((p) => p.mode)
  const [custom, setCustom] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  // Close the modal the moment the human answers (optimistic); the trace
  // event that follows ~60 ms later just confirms it.
  const [answeredFor, setAnsweredFor] = useState<number | null>(null)
  const visible = !!ask && answeredFor !== ask.ts

  const recorded = useMemo(() => {
    if (!ask || mode !== 'replay') return null
    const next = player.events.slice(player.get().cursor).find((e) => e.type === 'human.reply')
    return next?.answer ?? null
  }, [ask, mode])

  const send = useCallback(
    (answer: string) => {
      if (!ask || !answer.trim()) return
      setPicked(answer)
      setAnsweredFor(ask.ts)
      if (mode === 'live') {
        api.reply(answer).catch(() => setAnsweredFor(null)) // reopen if the relay rejected it
      } else {
        player.jumpToNext('human.reply') // replay: resume now instead of waiting out the hold
      }
    },
    [ask, mode],
  )

  // Replay with no interaction: highlight the recorded answer, then continue.
  useEffect(() => {
    setPicked(null)
    setCustom('')
    if (!recorded) return
    const speed = player.get().speed
    const pick = setTimeout(() => setPicked(recorded), 1400 / speed)
    const go = setTimeout(() => send(recorded), 2100 / speed)
    return () => {
      clearTimeout(pick)
      clearTimeout(go)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorded])

  // Number keys pick an option.
  useEffect(() => {
    if (!visible) return
    const opts = ask!.options.length ? ask!.options : ['Yes', 'No']
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < opts.length) send(opts[i])
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [visible, ask, send])

  return (
    <AnimatePresence>
      {visible && (
        <motion.div className="modal-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.18 } }}>
          <motion.div
            className="ask-card"
            initial={{ y: 40, scale: 0.92, opacity: 0, rotateX: 12 }}
            animate={{ y: 0, scale: 1, opacity: 1, rotateX: 0 }}
            exit={{ y: -16, scale: 0.97, opacity: 0, transition: { duration: 0.16 } }}
            transition={{ type: 'spring', stiffness: 170, damping: 18 }}
          >
            <div className="ask-sweep" />
            <div className="ask-kicker">
              <span className="pulse amber" /> TASK STATE · <b>input-required</b>
            </div>
            <div className="escalation">
              {['engineering', 'product', 'human'].map((k, i) => (
                <motion.span key={k} className="esc-step" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.25 }}>
                  {i > 0 && <span className="esc-arrow">→</span>}
                  <span className="chip" style={{ ['--c' as any]: TEAMS[k as keyof typeof TEAMS].color }}>
                    {k === 'human' ? 'You' : teamOf(k)?.name}
                  </span>
                </motion.span>
              ))}
            </div>
            <h2 className="ask-q">{ask!.question}</h2>
            <p className="ask-why">
              Engineering paused its A2A task. Product owns product calls, found the data split, and paused its own task to ask you. Your answer resumes both tasks.
            </p>
            <div className="ask-options">
              {(ask!.options.length ? ask!.options : ['Yes', 'No']).map((o, i) => (
                <motion.button
                  key={o}
                  className={`opt ${picked === o ? 'picked' : ''}`}
                  onClick={() => send(o)}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.45 + i * 0.1 }}
                  whileHover={{ y: -3 }}
                  whileTap={{ scale: 0.97 }}
                >
                  <span className="opt-key">{i + 1}</span>
                  {o}
                  {picked === o && recorded && <span className="opt-rec">recorded answer</span>}
                </motion.button>
              ))}
            </div>
            {mode === 'live' && (
              <form className="ask-custom" onSubmit={(e) => { e.preventDefault(); send(custom) }}>
                <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="…or type your own answer" />
                <button type="submit">Send ↵</button>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// ------------------------------------------------------------------ artifacts

const ICON: Record<string, string> = { md: '✎', diff: '±', json: '{}' }
const ext = (n: string) => n.split('.').pop() ?? ''

export function ArtifactDock() {
  const artifacts = usePlayer((p) => p.state.artifacts)
  const [open, setOpen] = useState<Artifact | null>(null)
  return (
    <>
      <div className="dock">
        <div className="dock-label">ARTIFACTS</div>
        <AnimatePresence>
          {artifacts.map((a) => {
            const origin = teamOf(a.path[0])
            const verdict = a.data?.verdict
            return (
              <motion.button
                layout
                key={a.id}
                className={`doc ${verdict ? `v-${verdict}` : ''}`}
                style={{ ['--c' as any]: origin?.color }}
                initial={{ opacity: 0, y: -60, rotate: -12, scale: 0.6 }}
                animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={{ type: 'spring', stiffness: 220, damping: 16 }}
                whileHover={{ y: -4 }}
                onClick={() => setOpen(a)}
                title={`Open ${a.name}`}
              >
                <span className="doc-icon">{ICON[ext(a.name)] ?? '▤'}</span>
                <span className="doc-text">
                  <span className="doc-name">{a.name}</span>
                  <span className="doc-path">
                    {a.path.map((k, i) => (
                      <span key={i}>
                        {i > 0 && ' › '}
                        <i style={{ color: teamOf(k)?.color }}>{k === 'human' ? 'you' : teamOf(k)?.name}</i>
                      </span>
                    ))}
                  </span>
                </span>
              </motion.button>
            )
          })}
        </AnimatePresence>
      </div>
      <AnimatePresence>{open && <ArtifactViewer a={open} onClose={() => setOpen(null)} />}</AnimatePresence>
    </>
  )
}

function ArtifactViewer({ a, onClose }: { a: Artifact; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  const kind = ext(a.name)
  return (
    <motion.div className="modal-scrim soft" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className="viewer"
        onClick={(e) => e.stopPropagation()}
        initial={{ scale: 0.9, opacity: 0, y: 30 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 220, damping: 22 }}
        style={{ ['--c' as any]: teamOf(a.path[0])?.color }}
      >
        <div className="viewer-head">
          <span className="doc-icon">{ICON[kind] ?? '▤'}</span>
          <div>
            <div className="viewer-name">{a.name}</div>
            <div className="viewer-sub">A2A artifact · created by {teamOf(a.path[0])?.name} · travelled {a.path.map((k) => (k === 'human' ? 'you' : teamOf(k)?.name)).join(' → ')}</div>
          </div>
          <button onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="viewer-body">
          {kind === 'diff' ? (
            <pre className="diff">
              {a.text.split('\n').map((l, i) => (
                <div key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('diff') ? 'hdr' : ''}>{l || ' '}</div>
              ))}
            </pre>
          ) : (
            <div className="md">
              {a.text.split('\n').map((l, i) =>
                l.startsWith('# ') ? <h3 key={i}>{l.slice(2)}</h3> : l.startsWith('- ') ? <li key={i}>{l.slice(2)}</li> : /^\d+\./.test(l) ? <li key={i} className="num">{l}</li> : l ? <p key={i}>{l}</p> : null,
              )}
              {a.data && (
                <>
                  <div className="md-sub">Structured data part (application/json)</div>
                  <pre className="json" dangerouslySetInnerHTML={{ __html: highlight(a.data) }} />
                </>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}

// ------------------------------------------------------------------ timeline

const TICK: Record<string, string> = {
  'a2a.request': '#c4b5fd', 'a2a.event': '#67e8f9', 'a2a.discover': '#22d3ee', 'human.ask': '#fbbf24',
  'human.reply': '#fbbf24', 'team.online': '#fb7185', 'team.joining': '#fb7185', 'run.end': '#4ade80', 'run.start': '#fbbf24',
}

export function Timeline() {
  const mode = usePlayer((p) => p.mode)
  const playing = usePlayer((p) => p.playing)
  const speed = usePlayer((p) => p.speed)
  const clock = usePlayer((p) => p.clock)
  const duration = usePlayer((p) => p.duration)
  const total = usePlayer((p) => p.total)
  const cursor = usePlayer((p) => p.cursor)
  void total
  const pct = duration > 0 ? Math.max(0, Math.min(1, clock / duration)) : 0
  const ticks = useMemo(
    () => player.events.map((e, i) => ({ e, x: duration > 0 ? player.times[i] / duration : 0 })).filter(({ e }) => TICK[e.type] || e.type === 'internal.msg'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [duration, mode, player.events.length],
  )

  const seek = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (mode !== 'replay') return
    const r = ev.currentTarget.getBoundingClientRect()
    player.seekTime(((ev.clientX - r.left) / r.width) * duration)
  }

  return (
    <footer className="timeline">
      <div className="tl-buttons">
        <button onClick={() => player.seek(0)} disabled={mode !== 'replay'} aria-label="Restart">⏮</button>
        <button className="tl-play" onClick={() => player.toggle()} disabled={mode !== 'replay'} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button onClick={() => player.seek(cursor + 1)} disabled={mode !== 'replay'} aria-label="Step">⏭</button>
        <div className="speeds">
          {[0.5, 1, 2, 4].map((s) => (
            <button key={s} className={speed === s ? 'on' : ''} onClick={() => player.setSpeed(s)} disabled={mode !== 'replay'}>
              {s}×
            </button>
          ))}
        </div>
      </div>
      <div className="tl-track" onClick={seek} role="slider" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Timeline">
        <div className="tl-rail" />
        <div className="tl-fill" style={{ width: `${pct * 100}%` }} />
        {ticks.map(({ e, x }, i) => (
          <span
            key={i}
            className={`tl-tick ${e.type === 'internal.msg' ? 'minor' : ''}`}
            style={{ left: `${x * 100}%`, background: TICK[e.type] ?? 'rgba(148,163,184,.35)' }}
            title={e.type}
          />
        ))}
        <div className="tl-head" style={{ left: `${pct * 100}%` }} />
      </div>
      <div className="tl-time">
        {(Math.max(0, clock) / 1000).toFixed(1)}s <span className="dim">/ {(duration / 1000).toFixed(1)}s</span>
      </div>
      <div className="tl-legend">
        <span><i style={{ background: '#c4b5fd' }} />request</span>
        <span><i style={{ background: '#67e8f9' }} />event</span>
        <span><i style={{ background: '#fbbf24' }} />human</span>
        <span><i style={{ background: '#fb7185' }} />join</span>
      </div>
    </footer>
  )
}

// ------------------------------------------------------------------ intro

export function Intro({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 3600)
    return () => clearTimeout(t)
  }, [onDone])
  const title = 'A2A Constellation'
  return (
    <motion.div className="intro" onClick={onDone} exit={{ opacity: 0, scale: 1.08, filter: 'blur(14px)' }} transition={{ duration: 0.9 }}>
      <div className="intro-inner">
        <motion.div className="intro-kicker" initial={{ opacity: 0, letterSpacing: '1.2em' }} animate={{ opacity: 1, letterSpacing: '0.45em' }} transition={{ duration: 1.4 }}>
          AGENT · TO · AGENT
        </motion.div>
        <h1 className="intro-title">
          {title.split('').map((c, i) => (
            <motion.span key={i} initial={{ opacity: 0, y: 40, rotateX: -90, filter: 'blur(10px)' }} animate={{ opacity: 1, y: 0, rotateX: 0, filter: 'blur(0px)' }} transition={{ delay: 0.25 + i * 0.045, type: 'spring', stiffness: 140, damping: 14 }}>
              {c === ' ' ? ' ' : c}
            </motion.span>
          ))}
        </h1>
        <motion.p className="intro-sub" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.4, duration: 0.8 }}>
          Four teams. Three open-source frameworks plus one with none. One protocol between them.
        </motion.p>
        <motion.div className="intro-fw" initial="h" animate="s" variants={{ s: { transition: { staggerChildren: 0.12, delayChildren: 1.9 } } }}>
          {[['LangGraph', '#a78bfa'], ['CrewAI Flows', '#38bdf8'], ['LlamaIndex Workflows', '#34d399'], ['Plain Python', '#fb7185'], ['a2a-sdk', '#fbbf24']].map(([n, c]) => (
            <motion.span key={n} style={{ ['--c' as any]: c }} variants={{ h: { opacity: 0, y: 14, scale: 0.8 }, s: { opacity: 1, y: 0, scale: 1 } }}>
              {n}
            </motion.span>
          ))}
        </motion.div>
        <motion.div className="intro-skip" initial={{ opacity: 0 }} animate={{ opacity: 0.6 }} transition={{ delay: 2.6 }}>
          click to enter
        </motion.div>
      </div>
    </motion.div>
  )
}

// ------------------------------------------------------------------ shipped card

export function ShipCard() {
  const s = usePlayer((p) => p.state)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const show = s.run.phase === 'completed' && dismissed !== s.run.id
  const teams = Object.keys(s.online).filter((k) => s.online[k] && k !== 'human').length
  const dur = (s.run.end - s.run.start) / 1000
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="ship"
          initial={{ opacity: 0, y: 40, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ type: 'spring', stiffness: 140, damping: 16, delay: 0.5 }}
        >
          <button className="ship-x" onClick={() => setDismissed(s.run.id)} aria-label="Dismiss">✕</button>
          <div className="ship-kicker">✓ SHIPPED</div>
          <div className="ship-title">{s.run.prompt}</div>
          <div className="ship-grid">
            <div><b><Num value={dur} format={(v) => `${v.toFixed(1)}s`} /></b><span>agent time</span></div>
            <div><b><Num value={teams} /></b><span>teams</span></div>
            <div><b><Num value={s.stats.a2a} /></b><span>A2A msgs</span></div>
            <div><b><Num value={s.stats.internal} /></b><span>internal</span></div>
            <div><b><Num value={s.artifacts.length} /></b><span>artifacts</span></div>
            <div><b>${s.stats.usd.toFixed(4)}</b><span>{s.run.brain === 'anthropic' ? 'Haiku 5.5' : `${s.run.brain} brain`}</span></div>
          </div>
          {s.run.brain !== 'anthropic' && s.stats.est > 0 && (
            <div className="ship-foot">Same run on Claude Haiku 5.5 ≈ ${s.stats.est.toFixed(4)}. A replay costs nothing.</div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
