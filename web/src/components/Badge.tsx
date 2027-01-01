import type { Group } from '../lib/exact.ts'
import { heatRamp } from './HabitMap.tsx'
import { rampColor } from '../lib/heat.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { AgentPicture } from './Agent.tsx'

/** How busy a spot is next to the busiest one, from 0 to 1. Lifted, so the quieter ones can still be told apart. */
export const heatOf = (rounds: number, most: number) => Math.sqrt(Math.min(1, rounds / Math.max(3, most)))

export const heatCss = (share: number) => `rgb(${rampColor(share, heatRamp(document.documentElement)).join(' ')})`

interface Props {
  group: Group
  /** In pixels. */
  radius: number
  heat: number
  /** Beside the map there is no heat below it, so it brings its own. */
  filled?: boolean
}

/** A spot's round badge: the ability's icon, or the agent's head for a weapon. Busier spots have a hotter edge. */
export function Badge({ group, radius, heat, filled }: Props) {
  const { ability, agent } = group.uses[0]!
  const style = { '--heat': heatCss(heat), width: 2 * radius, height: 2 * radius } as React.CSSProperties
  return (
    <span className="badge" data-filled={filled || undefined} style={style} aria-hidden="true">
      {ability ? <AbilityIcon id={ability} /> : <AgentPicture agent={agent} size={Math.round(radius * 1.5)} />}
    </span>
  )
}
