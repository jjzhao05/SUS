import { isRough, type Group } from '../lib/exact.ts'
import { heatRamp } from './mapParts.tsx'
import { rampColor } from '../lib/heat.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { AgentPicture } from './Agent.tsx'

export const heatCss = (share: number) => `rgb(${rampColor(share, heatRamp(document.documentElement)).join(' ')})`

interface Props {
  group: Group
  /** In pixels. */
  radius: number
  heat: number
  /** Beside the map there is no heat below it, so it brings its own. */
  filled?: boolean
  /** Shown instead of the agent's head. */
  icon?: string
}

/** A spot's round badge: the ability's icon, or the agent's head for a weapon. Busier spots have a hotter edge. */
export function Badge({ group, radius, heat, filled, icon }: Props) {
  const { agent } = group.uses[0]!
  const ability = icon ?? group.uses[0]!.ability
  const style = { '--heat': heatCss(heat), width: 2 * radius, height: 2 * radius } as React.CSSProperties
  return (
    <span className="badge" data-filled={filled || undefined} data-rough={isRough(group) || undefined} style={style} aria-hidden="true">
      {ability ? <AbilityIcon id={ability} /> : <AgentPicture agent={agent} size={Math.round(radius * 1.5)} />}
    </span>
  )
}
