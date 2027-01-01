import { useId, type ReactNode } from 'react'
import { KIND_LABEL, type Kind } from '../lib/abilities.ts'
import { count, possessive, readable } from '../lib/names.ts'
import { abilityUrl } from './AbilityIcon.tsx'
import { AgentPicture } from './Agent.tsx'

/** The order of the tiles, and the ability whose icon stands for each type. */
const TILES: [Kind, icon: string][] = [
  ['smokes', 'dark-cover'],
  ['flashes', 'curveball'],
  ['recon', 'recon-bolt'],
  ['traps', 'trapwire'],
  ['stall', 'incendiary'],
  ['other', 'tailwind'],
]

interface GroupProps {
  title: string
  /** Some: a dash. */
  all: boolean | 'some'
  onAll: (on: boolean) => void
  children: ReactNode
}

/** A title with a checkbox for everything below it. */
function TileGroup({ title, all, onAll, children }: GroupProps) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id}>
      <div className="tile-head">
        <h2 id={id}>{title}</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={all === true}
            ref={(box) => {
              if (box) box.indeterminate = all === 'some'
            }}
            onChange={(e) => onAll(e.target.checked)}
          />
          Select all
        </label>
      </div>
      {children}
    </div>
  )
}

interface KindTilesProps {
  chosen: readonly Kind[]
  /** The types they used in these rounds. */
  used: Kind[]
  onChange: (kinds: Kind[]) => void
}

export function KindTiles({ chosen, used, onChange }: KindTilesProps) {
  const every = TILES.map(([kind]) => kind)
  return (
    <TileGroup
      title="Utility type"
      all={chosen.length === every.length ? true : chosen.length > 0 && 'some'}
      onAll={(on) => onChange(on ? every : [])}
    >
      <div className="kind-tiles">
        {TILES.map(([kind, icon]) => {
          const on = chosen.includes(kind)
          const none = !used.includes(kind)
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              data-none={none || undefined}
              title={none ? 'Not used here' : undefined}
              onClick={() => onChange(on ? chosen.filter((k) => k !== kind) : [...chosen, kind])}
            >
              <i style={{ '--icon': `url("${abilityUrl(icon)}")` } as React.CSSProperties} />
              {KIND_LABEL[kind]}
            </button>
          )
        })}
      </div>
    </TileGroup>
  )
}

export interface PlayerChoice {
  player: string
  name: string
  /** Most played first. */
  agents: string[]
  /** Not in the latest match on this map. */
  past: boolean
}

interface PlayerTilesProps {
  players: PlayerChoice[]
  /** Null means everyone. */
  chosen: string[] | null
  agent: string | null
  showPast: boolean
  onShowPast: (shown: boolean) => void
  onChange: (players: string[] | null) => void
  onAgent: (agent: string | null) => void
}

export function PlayerTiles({ players, chosen, agent, showPast, onShowPast, onChange, onAgent }: PlayerTilesProps) {
  const isOn = (player: string) => chosen === null || chosen.includes(player)
  const [now, past] = [players.filter((p) => !p.past), players.filter((p) => p.past)]
  const only = chosen?.length === 1 ? players.find((p) => p.player === chosen[0]) : undefined
  const agents = only ? only.agents : agent ? [agent] : []

  function toggle(player: string) {
    const next = players.map((p) => p.player).filter((p) => (p === player ? !isOn(p) : isOn(p)))
    onChange(next.length === players.length ? null : next)
  }
  const tile = ({ player, name, agents }: PlayerChoice) => (
    <button key={player} type="button" aria-pressed={isOn(player)} title={`${name}: ${agents.map(readable).join(', ')}`} onClick={() => toggle(player)}>
      <AgentPicture agent={only?.player === player && agent ? agent : agents[0]!} size={26} />
      <b>{name}</b>
      {agents.length > 1 && <small>+{agents.length - 1}</small>}
    </button>
  )
  return (
    <TileGroup title="Player" all={chosen === null ? true : chosen.length > 0 && 'some'} onAll={(on) => onChange(on ? null : [])}>
      <div className="player-tiles">
        {now.map(tile)}
        {past.length > 0 && (
          <button type="button" className="text-button" data-wide={now.length % 2 === 0 || undefined} aria-expanded={showPast} onClick={() => onShowPast(!showPast)}>
            {showPast ? 'Hide' : 'Show'} {count(past.length, 'past player')}
          </button>
        )}
        {showPast && past.map(tile)}
      </div>
      {(agents.length > 1 || (agent && !only)) && (
        <div className="picks" role="group" aria-label="Agent">
          <span className="muted">{only ? `${possessive(only.name)} agents` : 'Agent'}</span>
          <button type="button" className="pick" aria-pressed={agent === null} onClick={() => onAgent(null)}>
            All agents
          </button>
          {agents.map((a) => (
            <button key={a} type="button" className="pick" aria-pressed={agent === a} onClick={() => onAgent(agent === a ? null : a)}>
              <AgentPicture agent={a} size={20} />
              {readable(a)}
            </button>
          ))}
        </div>
      )}
    </TileGroup>
  )
}
