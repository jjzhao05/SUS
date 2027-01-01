import type { XY } from '../data/types.ts'
import type { Group } from './exact.ts'

const AREAS_SHOWN = 12
/** A spot used in this many rounds gets a badge. */
export const BADGE_ROUNDS = 3
/** The count of a pile is always on this part of its top right, so it never jumps to another side. */
export const COUNT = 0.8

/** Badges that would touch, drawn as the first one with a count. Positions are in pixels. */
export interface Pile {
  x: number
  y: number
  radius: number
  groups: Group[]
}

/** The badges for some groups, most rounds first. */
export function pileUp(groups: Group[], place: (xy: XY) => { x: number; y: number }, size = 1, without: Group | null = null): Pile[] {
  const found: Pile[] = []
  for (const group of groups) {
    if (group.rounds < BADGE_ROUNDS || group === without) continue
    const at = place(group.xy)
    const radius = size * (11 + 8 * Math.sqrt(group.rounds / groups[0]!.rounds))
    const pile = found.find((p) => Math.hypot(p.x - at.x, p.y - at.y) < p.radius + radius + 2)
    if (pile) pile.groups.push(group)
    else found.push({ ...at, radius, groups: [group] })
  }
  return found
}

/** What the whole map has room for. */
export const shownAreas = (areas: Group[]) => areas.slice(0, AREAS_SHOWN)

/** How busy a spot is next to the busiest one, from 0 to 1. Lifted, so the quieter ones can still be told apart. */
export const heatOf = (rounds: number, most: number) => Math.sqrt(Math.min(1, rounds / Math.max(3, most)))
