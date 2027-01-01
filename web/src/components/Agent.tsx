import type { ReactNode } from 'react'
import { agentFile, readable } from '../lib/names.ts'

const pictures = import.meta.glob<string>('../assets/agents/*.png', { eager: true, query: '?url', import: 'default' })

export const agentUrl = (agent: string): string | undefined => pictures[`../assets/agents/${agentFile(agent)}.png`]

/** The agent's picture. Without one it shows `fallback`, or nothing when a name beside it says who it is. */
export function AgentPicture({ agent, size = 24, fallback = null }: { agent: string; size?: number; fallback?: ReactNode }) {
  const picture = agentUrl(agent)
  return picture ? <img className="agent-picture" src={picture} width={size} height={size} alt="" /> : fallback
}

/** An agent's picture and name. */
export function Agent({ agent, size }: { agent: string; size?: number }) {
  return (
    <span className="agent">
      <AgentPicture agent={agent} size={size} />
      {readable(agent)}
    </span>
  )
}
