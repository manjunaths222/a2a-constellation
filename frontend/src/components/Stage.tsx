// The constellation: teams as glowing systems, agents in orbit, A2A lanes
// between leads only. Pure SVG driven by derived state; the FX canvas sits on top.
import { AnimatePresence, motion } from 'framer-motion'
import { memo } from 'react'
import { registerCameraTarget } from '../lib/fx'
import { H, LANES, TEAMS, TEAM_ORDER, W, agentPos, lane, laneKey, memberAngle, type TeamMeta } from '../lib/layout'
import { usePlayer } from '../lib/store'
import type { Derived } from '../lib/types'
import { FxCanvas } from './FxCanvas'

const TASK_LABEL: Record<string, string> = {
  'usage-analysis': 'Analysing usage data', research: 'Scanning competitors + a11y', 'acceptance-criteria': 'Writing acceptance criteria',
  'apply-decision': 'Updating the spec', 'consult-escalation': 'Checking if data settles it', 'review-fix': 'Reviewing the fix', 'release-notes': 'Drafting release notes', 'tech-plan': 'Planning the build',
  'frontend-impl': 'Building the UI', 'backend-impl': 'Building the API', integrate: 'Integrating the diff', 'fix-bug': 'Fixing the QA bug',
  'test-plan': 'Planning test suites', 'ui-tests': 'Running UI snapshots', 'api-tests': 'Running API contract tests',
  'a11y-tests': 'Running axe-core audit', verdict: 'Deciding the verdict', 'appsec-review': 'Reviewing the diff',
}
const noteText = (n: string) => TASK_LABEL[n] ?? n

const initials = (s: string) => s.split(/\s+/).map((w) => w[0]).join('').slice(0, 2)

export function Stage() {
  const s = usePlayer((p) => p.state)
  return (
    <div className="stage">
      <svg className="stage-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        <defs>
          {TEAM_ORDER.map((k) => (
            <radialGradient id={`fill-${k}`} key={k}>
              <stop offset="0%" stopColor={TEAMS[k].color} stopOpacity="0.22" />
              <stop offset="60%" stopColor={TEAMS[k].color} stopOpacity="0.06" />
              <stop offset="100%" stopColor={TEAMS[k].color} stopOpacity="0" />
            </radialGradient>
          ))}
          <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <linearGradient id="lane-grad" x1="0" x2="1">
            <stop offset="0%" stopColor="#c4b5fd" />
            <stop offset="100%" stopColor="#67e8f9" />
          </linearGradient>
        </defs>
        <g ref={registerCameraTarget}>
          <Lanes s={s} />
          {TEAM_ORDER.map((k) => (
            <AnimatePresence key={k}>
              {(s.online[k] || s.joining[k]) && <Team key={k} meta={TEAMS[k]} s={s} ghost={!s.online[k]} />}
            </AnimatePresence>
          ))}
          {!s.online.security && !s.joining.security && <EmptySlot />}
        </g>
      </svg>
      <FxCanvas />
    </div>
  )
}

function Lanes({ s }: { s: Derived }) {
  return (
    <g>
      {LANES.map(([a, b]) => {
        const on = s.online[a] && s.online[b]
        const L = lane(a, b)
        const info = s.lanes[laneKey(a, b)]
        const hot = info && s.lastTs - info.lastTs < 2500
        return (
          <g key={`${a}-${b}`} opacity={on ? 1 : 0}>
            <path d={L.d} className="lane-base" />
            {on && (
              <motion.path
                d={L.d}
                className={`lane-flow ${hot ? 'hot' : ''}`}
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
              />
            )}
            {on && info && (
              <g transform={`translate(${(L.x1 + 2 * L.cx + L.x2) / 4}, ${(L.y1 + 2 * L.cy + L.y2) / 4})`}>
                <rect x={-26} y={-11} width={52} height={22} rx={11} className="lane-count" />
                <text className="lane-count-text" textAnchor="middle" dy="4.5">{info.count} msg</text>
              </g>
            )}
          </g>
        )
      })}
    </g>
  )
}

function EmptySlot() {
  const m = TEAMS.security
  return (
    <g className="empty-slot">
      <circle cx={m.x} cy={m.y} r={m.r * 0.8} />
      <text x={m.x} y={m.y - 6} textAnchor="middle">open slot</text>
      <text x={m.x} y={m.y + 16} textAnchor="middle" className="sub">any A2A team can join</text>
    </g>
  )
}

const Team = memo(function Team({ meta, s, ghost }: { meta: TeamMeta; s: Derived; ghost: boolean }) {
  const lead = s.leadState[meta.key]
  const leadAgent = s.agents[`${meta.key}:${meta.lead}`]
  const busyCount = meta.members.filter((m) => s.agents[`${meta.key}:${m}`]?.busy).length + (leadAgent?.busy ? 1 : 0)
  const state = meta.key === 'human' ? (s.ask ? 'input-required' : s.run.phase === 'completed' ? 'completed' : '') : lead?.state ?? ''
  const verdictFail = meta.key === 'qa' && s.verdict?.verdict === 'fail' && lead?.state !== 'working'
  const ring = verdictFail ? 'failed' : state

  return (
    <motion.g
      initial={{ opacity: 0, scale: 0.2 }}
      animate={{ opacity: ghost ? 0.45 : 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.4 }}
      transition={{ type: 'spring', stiffness: 120, damping: 14, delay: meta.key === 'security' ? 0 : TEAM_ORDER.indexOf(meta.key) * 0.12 }}
      style={{ originX: `${meta.x}px`, originY: `${meta.y}px` }}
      className={`team team-${meta.key} ${busyCount ? 'busy' : ''} ring-${ring}`}
    >
      {/* membrane */}
      <circle cx={meta.x} cy={meta.y} r={meta.r * 1.25} fill={`url(#fill-${meta.key})`} />
      <circle cx={meta.x} cy={meta.y} r={meta.r} className="membrane" stroke={meta.color} />
      <circle cx={meta.x} cy={meta.y} r={meta.r - 8} className="membrane-inner" stroke={meta.color} />

      {meta.members.length > 0 && (
        <g className="orbit-spin" style={{ transformOrigin: `${meta.x}px ${meta.y}px` }}>
          <circle cx={meta.x} cy={meta.y} r={meta.key === 'security' ? 74 : 86} className="orbit" stroke={meta.color} />
        </g>
      )}

      {/* intra-team links: agents share memory and talk directly inside the boundary */}
      {meta.members.map((m) => {
        const p = agentPos(meta.key, m)
        return <line key={m} x1={meta.x} y1={meta.y} x2={p.x} y2={p.y} className="intra" stroke={meta.color} />
      })}

      {/* task state ring around the lead */}
      <TaskRing meta={meta} state={ring} />

      {/* lead */}
      <Agent team={meta} name={meta.lead} x={meta.x} y={meta.y} r={meta.key === 'human' ? 30 : 32} s={s} lead />

      {meta.members.map((m, i) => {
        const p = agentPos(meta.key, m)
        const a = memberAngle(i, meta.members.length)
        return <Agent key={m} team={meta} name={m} x={p.x} y={p.y} r={19} s={s} angle={a} />
      })}

      {/* labels */}
      <text x={meta.x} y={meta.y - meta.r - 34} textAnchor="middle" className="team-name" fill={meta.color}>
        {meta.glyph} {meta.name}
      </text>
      <g transform={`translate(${meta.x}, ${meta.y + meta.r + 26})`}>
        <rect x={-meta.framework.length * 3.9 - 14} y={-12} width={meta.framework.length * 7.8 + 28} height={24} rx={12} className="fw-badge" stroke={meta.color} />
        <text textAnchor="middle" dy="4.5" className="fw-text">{meta.framework}</text>
      </g>
      {meta.key !== 'human' && (() => {
        const n = leadAgent && (leadAgent.busy || s.lastTs - leadAgent.lastTs < 1500) ? leadAgent.note : ''
        return (
          <text x={meta.x} y={meta.y + meta.r + 54} textAnchor="middle" className={n ? 'a2a-tag lead-note' : 'a2a-tag'} fill={n ? meta.color : undefined}>
            {n ? `${leadAgent!.busy ? '● ' : ''}${meta.lead}: ${noteText(n).slice(0, 64)}` : '1 Agent Card · A2A at the edge'}
          </text>
        )
      })()}
      {lead?.state && meta.key !== 'human' && (
        <g transform={`translate(${meta.x + meta.r * 0.6}, ${meta.y + meta.r * 0.9})`}>
          <rect x={0} y={-12} width={lead.state.length * 7.6 + 22} height={24} rx={12} className={`state-pill s-${ring}`} />
          <text x={11} dy="4.5" className="state-text">{ring === 'failed' ? 'verdict: fail' : lead.state}</text>
        </g>
      )}
    </motion.g>
  )
})

function TaskRing({ meta, state }: { meta: TeamMeta; state: string }) {
  const r = meta.key === 'human' ? 44 : 46
  if (!state) return null
  return (
    <g style={{ transformOrigin: `${meta.x}px ${meta.y}px` }} className={`task-ring tr-${state}`}>
      <circle cx={meta.x} cy={meta.y} r={r} className="tr-track" />
      <circle cx={meta.x} cy={meta.y} r={r} className="tr-arc" pathLength={100} />
      {state === 'completed' && (
        <motion.path
          d={`M${meta.x - 9},${meta.y + r - 2} l6,6 l12,-12`}
          className="tr-check"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.5 }}
          transform={`translate(0 ${-r * 2 + 4})`}
        />
      )}
    </g>
  )
}

function Agent({ team, name, x, y, r, s, lead, angle }: {
  team: TeamMeta; name: string; x: number; y: number; r: number; s: Derived; lead?: boolean; angle?: number
}) {
  const a = s.agents[`${team.key}:${name}`]
  const busy = !!a?.busy
  const recent = a && s.lastTs - a.lastTs < 1200
  const labelBelow = angle === undefined ? true : Math.sin(angle) > -0.3
  const ly = labelBelow ? y + r + 17 : y - r - 9
  return (
    <g className={`agent ${busy ? 'is-busy' : ''} ${lead ? 'lead' : ''}`}>
      {busy && <circle cx={x} cy={y} r={r + 10} className="agent-halo" fill={team.color} filter="url(#soft)" />}
      <circle cx={x} cy={y} r={r} className="agent-core" stroke={team.color} />
      <circle cx={x} cy={y} r={r - 5} fill={team.color} opacity={busy ? 0.95 : 0.35} className="agent-fill" />
      <text x={x} y={y + (lead ? 5 : 4)} textAnchor="middle" className={lead ? 'agent-initials lead' : 'agent-initials'}>
        {team.key === 'human' ? '👤' : initials(name)}
      </text>
      {!lead && <text x={x} y={ly} textAnchor="middle" className="agent-name">{name}</text>}
      {lead && team.key !== 'human' && <text x={x} y={y + r + 18} textAnchor="middle" className="agent-name lead-name">{name}</text>}
      <AnimatePresence>
        {(busy || recent) && a?.note && (() => {
          // Members: bubble sits outside the membrane, along the member's direction.
          // Lead: bubble sits on the membrane's top edge, under the team name.
          const BW = 176
          let bx: number
          let by: number
          if (lead || angle === undefined) {
            return null // the lead's note is shown under the framework badge instead
          } else if (Math.sin(angle) < -0.3) {
            bx = x + r + 10 // top member: bubble to its right, clear of the team name
            by = y - 22
          } else {
            const dx = Math.cos(angle)
            const dy = Math.sin(angle)
            const R = team.r + 34
            bx = team.x + dx * R - BW / 2 + dx * 40
            by = team.y + dy * R - 22 + (dy > 0.3 ? 14 : dy < -0.3 ? -10 : 0)
          }
          return (
            <motion.foreignObject
              key={a.note + busy}
              x={bx}
              y={by}
              width={BW}
              height={44}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              style={{ overflow: 'visible' }}
            >
              <div className={`bubble ${busy ? 'thinking' : ''}`} style={{ borderColor: team.color }}>
                {busy && <span className="dots"><i /><i /><i /></span>}
                {busy ? noteText(a.note) : a.note}
              </div>
            </motion.foreignObject>
          )
        })()}
      </AnimatePresence>
    </g>
  )
}
