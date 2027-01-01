import type { Side } from '../data/types.ts'
import { readable } from '../lib/names.ts'
import { AgentPicture } from './Agent.tsx'

/** An agent's head on a red square for attackers, or a blue one for defenders. The home page draws the same box on its map. */
export function Face({ agent, side, size }: { agent: string; side: Side; size: number }) {
  return (
    <span className="face" data-side={side} style={{ width: size, height: size }}>
      <AgentPicture agent={agent} size={size} fallback={readable(agent).slice(0, 2)} />
    </span>
  )
}

/** A cross for a death, in the color of the side that lost a player. */
export function DeathMark({ side, style }: { side: Side; style?: React.CSSProperties }) {
  return (
    <svg className="death-mark" data-side={side} style={style} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 2l8 8M10 2l-8 8" />
      <path d="M2 2l8 8M10 2l-8 8" />
    </svg>
  )
}
