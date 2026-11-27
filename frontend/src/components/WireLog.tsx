// Right panel: the A2A wire (cross-team only), the chatter inside teams,
// and the live Agent Cards. Click any wire entry to inspect the raw payload.
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { TEAMS, teamOf } from '../lib/layout'
import { usePlayer } from '../lib/store'
import type { TraceEvent } from '../lib/types'

type Tab = 'wire' | 'inside' | 'cards'

const tname = (k?: string | null) => (k === 'human' ? 'You' : teamOf(k)?.name ?? k ?? '—')
const tcolor = (k?: string | null) => teamOf(k)?.color ?? '#94a3b8'

export function WireLog() {
  const [tab, setTab] = useState<Tab>('wire')
  const [open, setOpen] = useState<TraceEvent | null>(null)
  const wire = usePlayer((p) => p.state.wire)
  const internal = usePlayer((p) => p.state.internal)
  const cards = usePlayer((p) => p.state.cards)
  const list = tab === 'wire' ? wire : internal
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [list.length, tab])

  return (
    <aside className="panel">
      <div className="tabs" role="tablist">
        <TabBtn on={tab === 'wire'} onClick={() => setTab('wire')} label="A2A wire" count={wire.length} />
        <TabBtn on={tab === 'inside'} onClick={() => setTab('inside')} label="Inside teams" count={internal.length} />
        <TabBtn on={tab === 'cards'} onClick={() => setTab('cards')} label="Agent Cards" count={Object.keys(cards).length} />
      </div>
      <div className="tab-hint">
        {tab === 'wire' && 'Only team leads speak A2A. Every hop below crossed a process boundary.'}
        {tab === 'inside' && 'Real handoffs inside each team: the data passed through framework state or events. Never A2A.'}
        {tab === 'cards' && 'Published at /.well-known/agent-card.json. Peers are found by skill.'}
      </div>
      <div className="log" ref={scroller}>
        {tab === 'cards' ? (
          Object.entries(cards).map(([k, c]) => <CardView key={k} team={k} card={c} onOpen={() => setOpen({ type: 'agent-card', ts: 0, run: null, payload: c, team: k })} />)
        ) : (
          <AnimatePresence initial={false}>
            {list.slice(-160).map((e) => (
              <motion.button
                layout="position"
                key={`${e.seq}-${e.ts}-${e.type}`}
                className={`entry e-${e.type.replace('.', '-')} ${e.state ? `st-${e.state}` : ''}`}
                initial={{ opacity: 0, x: 30, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                onClick={() => setOpen(e)}
              >
                {tab === 'wire' ? <WireRow e={e} /> : <InsideRow e={e} />}
              </motion.button>
            ))}
          </AnimatePresence>
        )}
        {tab !== 'cards' && list.length === 0 && <div className="empty">Nothing on the wire yet. Press play.</div>}
      </div>
      <AnimatePresence>{open && <JsonDrawer e={open} onClose={() => setOpen(null)} />}</AnimatePresence>
    </aside>
  )
}

function TabBtn({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button role="tab" aria-selected={on} className={`tab ${on ? 'on' : ''}`} onClick={onClick}>
      {label} <span className="count">{count}</span>
      {on && <motion.span layoutId="tab-ink" className="tab-ink" />}
    </button>
  )
}

function Chip({ k }: { k?: string | null }) {
  return (
    <span className="chip" style={{ ['--c' as any]: tcolor(k) }}>
      {tname(k)}
    </span>
  )
}

function WireRow({ e }: { e: TraceEvent }) {
  const time = new Date(e.ts).toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' })
  let tag = ''
  let body: React.ReactNode = null
  switch (e.type) {
    case 'a2a.request':
      tag = 'SendStreamingMessage'
      body = e.label
      break
    case 'a2a.event':
      tag = e.kind === 'artifact_update' ? 'artifact' : e.state ?? e.kind
      body = e.kind === 'artifact_update' ? `📄 ${e.artifact?.name}` : e.text || <span className="dim">{e.kind}</span>
      break
    case 'a2a.discover':
      tag = 'discover'
      body = e.to ? `skill “${e.skill}” → ${tname(e.to)}` : `skill “${e.skill}” → none online`
      break
    case 'human.ask':
      tag = 'input-required'
      body = e.question
      break
    case 'human.reply':
      tag = 'answer'
      body = e.answer
      break
    case 'team.online':
      tag = 'card published'
      body = `${tname(e.team)} is online`
      break
    case 'team.offline':
      tag = 'offline'
      body = tname(e.team)
      break
    case 'run.start':
      tag = 'run'
      body = e.prompt
      break
    case 'run.end':
      tag = e.state
      body = `${(e.durationMs / 1000).toFixed(1)}s`
      break
  }
  const verdict = e.artifact?.data?.verdict
  return (
    <>
      <div className="row-top">
        <span className="time">{time}</span>
        {e.frm && <Chip k={e.frm} />}
        {e.to !== undefined && e.type !== 'team.online' && <span className="arrow">{e.type === 'a2a.event' ? '⇠' : '→'}</span>}
        {e.to && <Chip k={e.to} />}
        {e.type.startsWith('team') && <Chip k={e.team} />}
        <span className={`tag t-${tag} ${verdict ? `v-${verdict}` : ''}`}>{verdict ? `verdict: ${verdict}` : tag}</span>
      </div>
      <div className="row-body">{body}</div>
    </>
  )
}

function InsideRow({ e }: { e: TraceEvent }) {
  return (
    <>
      <div className="row-top">
        <span className="fw" style={{ ['--c' as any]: tcolor(e.team) }}>{teamOf(e.team)?.name}</span>
        {e.via && <span className="via">via {e.via}</span>}
      </div>
      <div className="row-body">
        <b style={{ color: tcolor(e.team) }}>{e.frm}</b> <span className="dim">→ {e.to}</span>
        <div className="inside-text">{e.text}</div>
      </div>
    </>
  )
}

function CardView({ team, card, onOpen }: { team: string; card: any; onOpen: () => void }) {
  const m = TEAMS[team as keyof typeof TEAMS]
  return (
    <motion.button className="card-view" style={{ ['--c' as any]: m?.color }} onClick={onOpen} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <div className="cv-head">
        <span className="cv-name">{card?.name}</span>
        <span className="cv-url">{card?.supportedInterfaces?.[0]?.url}</span>
      </div>
      <div className="cv-desc">{card?.description}</div>
      <div className="cv-skills">
        {(card?.skills ?? []).map((s: any) => (
          <span key={s.id} className="skill">⚡ {s.id}</span>
        ))}
        {card?.capabilities?.streaming && <span className="skill cap">streaming</span>}
      </div>
    </motion.button>
  )
}

function JsonDrawer({ e, onClose }: { e: TraceEvent; onClose: () => void }) {
  const payload = e.payload ?? e
  useEffect(() => {
    const k = (ev: KeyboardEvent) => ev.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <motion.div className="drawer" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 260 }}>
      <div className="drawer-head">
        <span>{e.type === 'agent-card' ? 'Agent Card' : e.type === 'a2a.request' ? 'JSON-RPC request' : e.type === 'a2a.event' ? 'StreamResponse event' : e.type}</span>
        <button onClick={onClose} aria-label="Close">✕</button>
      </div>
      <pre className="json" dangerouslySetInnerHTML={{ __html: highlight(payload) }} />
    </motion.div>
  )
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function highlight(obj: unknown): string {
  const json = esc(JSON.stringify(obj, null, 2) ?? '')
  return json.replace(
    /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
    (m) => {
      let cls = 'j-num'
      if (m.startsWith('"')) cls = m.endsWith(':') ? 'j-key' : 'j-str'
      else if (/true|false/.test(m)) cls = 'j-bool'
      else if (m === 'null') cls = 'j-null'
      return `<span class="${cls}">${m}</span>`
    },
  )
}
