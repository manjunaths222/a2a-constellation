// Turns raw trace events into one-line, human captions for the stage.
import { teamOf } from './layout'
import type { TraceEvent } from './types'

const name = (k?: string | null) => (k === 'human' ? 'You' : teamOf(k)?.name ?? k ?? '?')

export function narrate(e: TraceEvent): { text: string; tone: string } | null {
  switch (e.type) {
    case 'run.start':
      return { text: `You ask: “${e.prompt}”`, tone: 'human' }
    case 'a2a.discover':
      if (!e.to) return { text: `${name(e.frm)} looks for a team with skill “${e.skill}”. None is online yet.`, tone: 'muted' }
      return {
        text: `${name(e.frm)} reads Agent Cards and finds ${name(e.to)} by skill “${e.skill}”. No hard-coded URL.`,
        tone: 'discover',
      }
    case 'a2a.request':
      return { text: `${name(e.frm)} → ${name(e.to)} over A2A: ${e.label}`, tone: e.frm ?? 'a2a' }
    case 'a2a.event': {
      if (e.kind === 'artifact_update') {
        const a = e.artifact
        if (a?.name === 'test-report.json' && a?.data?.verdict === 'fail' && e.frm === 'qa')
          return { text: `QA rejects round ${a.data.round}: ${String(a.data.defects?.[0] ?? '').replace(/^FAIL[^:]*:\s*/, '')}`, tone: 'fail' }
        if (a?.name === 'test-report.json' && a?.data?.verdict === 'pass' && e.frm === 'qa')
          return { text: `QA approves round ${a.data.round}. All suites green.`, tone: 'pass' }
        return { text: `${name(e.frm)} hands ${name(e.to)} an artifact: ${a?.name}`, tone: e.frm ?? 'a2a' }
      }
      if (e.state === 'input-required')
        return { text: `${name(e.frm)} pauses its task (input-required): “${e.text}”`, tone: 'ask' }
      if (e.state === 'completed' && e.frm !== 'qa') return { text: `${name(e.frm)} completes its task for ${name(e.to)}.`, tone: 'pass' }
      if (e.state === 'working' && e.text) return { text: `${name(e.frm)}: ${e.text}`, tone: e.frm ?? 'a2a' }
      return null
    }
    case 'team.joining':
      return { text: `A new team is booting on its own port…`, tone: 'security' }
    case 'team.online':
      return { text: `${name(e.team)} joins and publishes its Agent Card. Nobody else was reconfigured.`, tone: 'security' }
    case 'team.offline':
      return { text: `${name(e.team)} left the network.`, tone: 'muted' }
    case 'human.ask':
      return { text: `A product decision escalates Engineering → Product → you.`, tone: 'ask' }
    case 'human.reply':
      return { text: `You decide: “${e.answer}”. The paused tasks resume.`, tone: 'human' }
    case 'run.end':
      if (e.state === 'completed') return { text: `Shipped in ${(e.durationMs / 1000).toFixed(1)}s of agent time.`, tone: 'pass' }
      return { text: `Run ended: ${e.state}${e.error ? ` (${e.error})` : ''}`, tone: 'fail' }
    case 'log':
      return { text: `${name(e.team)}: ${e.text}`, tone: 'muted' }
    default:
      return null
  }
}
