import { count, readable } from '../lib/names.ts'
import { AgentPicture } from './Agent.tsx'
import { Meter } from './ui.tsx'

interface Props {
  cards: { player: string; name: string; /** Most played first. */ agents: string[]; count: number }[]
  /** What the counts are a part of: every use shown, or every round of these matches. */
  total: number
  chosen: string | null
  unit: 'use' | 'round'
  onChoose: (player: string | null) => void
}

/** One button per player, with how much of the total is theirs. */
export function PlayerCards({ cards, total, chosen, unit, onChoose }: Props) {
  if (cards.length === 0) return null
  return (
    <ul className="players" aria-label="Player">
      <li>
        <button type="button" aria-pressed={chosen === null} onClick={() => onChoose(null)}>
          <span className="player-text">
            <b>All players</b>
            <span className="muted">{count(total, unit)}</span>
          </span>
        </button>
      </li>
      {cards.map(({ player, name, agents, count: n }) => (
        <li key={player}>
          <button
            type="button"
            aria-pressed={chosen === player}
            // Without the weapon there is nothing to show. Abilities fall back to a type they do use.
            disabled={unit === 'round' && n === 0 && chosen !== player}
            title={agents.map(readable).join(', ')}
            onClick={() => onChoose(chosen === player ? null : player)}
          >
            {agents[0] && <AgentPicture agent={agents[0]} size={36} />}
            <span className="player-text">
              <span className="player-name">
                <b>{name}</b>
                {agents.slice(1).map((agent) => (
                  <AgentPicture key={agent} agent={agent} size={18} />
                ))}
                <span className="visually-hidden">{agents.map(readable).join(', ')}</span>
              </span>
              <span className="muted">{n === 0 ? 'Not used' : `${count(n, unit)}, ${Math.round((n / total) * 100)}%`}</span>
            </span>
            {n > 0 && <Meter share={n / total} />}
          </button>
        </li>
      ))}
    </ul>
  )
}

interface AgentButtonsProps {
  agents: string[]
  chosen: string | null
  onChoose: (agent: string | null) => void
}

/** Every agent they played, in one row. */
export function AgentButtons({ agents, chosen, onChoose }: AgentButtonsProps) {
  if (agents.length === 0) return null
  return (
    <div className="agent-buttons" role="group" aria-label="Agent">
      <button type="button" aria-pressed={chosen === null} onClick={() => onChoose(null)}>
        All agents
      </button>
      {agents.map((agent) => (
        <button key={agent} type="button" aria-pressed={chosen === agent} onClick={() => onChoose(chosen === agent ? null : agent)}>
          <AgentPicture agent={agent} size={24} />
          {readable(agent)}
        </button>
      ))}
    </div>
  )
}
