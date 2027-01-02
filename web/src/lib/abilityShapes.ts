import type { AbilityUse, XY } from '../data/types.ts'
import { roundCount, type Use } from './exact.ts'
import { distance, onFloor } from './spots.ts'

interface Size {
  /** Meters from the player to where it starts, and how far it goes from there. */
  from: number
  long: number
  wide: number
  seconds: number
  /** Meters between two parallel walls. */
  apart?: number
  /** Stops at the first wall. Everything else goes through walls. */
  stops?: boolean
  /** How far it goes isn't in the data, so it fades out from its start, with an arrow for the direction. */
  onward?: boolean
}

/** Sizes in meters, from wiki.playvalorant.com. Only abilities that start at the player. */
export const SIZES: Readonly<Record<string, Size>> = {
  'toxic-screen': { from: 0, long: 60, wide: 1, seconds: Infinity },
  'fast-lane': { from: 0, long: 45, wide: 0.6, seconds: 6, apart: 3.5, stops: true },
  'rolling-thunder': { from: 8, long: 32, wide: 18, seconds: 2.5 },
  nightfall: { from: 0, long: 40, wide: 20, seconds: 2.5 },
  "hunter's-fury": { from: 0, long: 66, wide: 3.5, seconds: 1.5 },
  'fault-line': { from: 8, long: 24, wide: 8, seconds: 1.5, onward: true },
  'guiding-light': { from: 3, long: 33, wide: 1, seconds: 2, onward: true },
}

export interface AbilityShape {
  key: string
  ability: string
  side: AbilityUse['side']
  /** Corners in game units. */
  areas: XY[][]
  /** Where the player stood. */
  start: XY
  /** The middle line of a shape whose end isn't known. Its length means nothing. */
  onward: [from: XY, to: XY] | null
}

const METER = 100

/** The shapes that are on the map at one moment. */
export function shapesAt(casts: AbilityUse[], t: number, walls: XY[][] | null): AbilityShape[] {
  return casts.flatMap((cast, i) => {
    const size = SIZES[cast.ability]
    const length = cast.aim && Math.hypot(...cast.aim)
    const start = cast.phase === 'before' ? 0 : cast.t
    if (!size || !length || t < start || t - start >= size.seconds) return []
    const [x, y]: XY = [cast.aim![0] / length, cast.aim![1] / length]
    const point = (ahead: number, aside: number): XY => [
      cast.cast_xy[0] + (x * ahead - y * aside) * METER,
      cast.cast_xy[1] + (y * ahead + x * aside) * METER,
    ]
    const strip = (middle: number): XY[] => {
      let end = size.from + size.long
      if (size.stops && walls) for (let d = 1; d <= end; d += 0.5) if (!onFloor(walls, point(d, middle))) end = d
      const [a, b] = [middle - size.wide / 2, middle + size.wide / 2]
      return [point(size.from, a), point(end, a), point(end, b), point(size.from, b)]
    }
    const areas = size.apart ? [strip(-size.apart / 2), strip(size.apart / 2)] : [strip(0)]
    const onward: AbilityShape['onward'] = size.onward ? [point(size.from, 0), point(size.from + size.long, 0)] : null
    return [{ key: `${i}`, ability: cast.ability, side: cast.side, areas, start: cast.cast_xy, onward }]
  })
}

export interface Wall {
  corners: XY[]
  uses: Use[]
  rounds: number
  /** Part of the rounds with a wall, from 0 to 1. */
  share: number
}

const WALL = 'toxic-screen'
/** Walls this close, in units and degrees, count as the same one. */
const SAME = { start: 400, turn: 10 }
const MOST_WALLS = 5

/** Where a team puts Viper's wall, most rounds first. A wall used once, or in under 5% of the rounds, is no habit. */
export function usualWalls(uses: Use[]): Wall[] {
  const all = uses.filter((u) => u.what === WALL && u.aim && Math.hypot(...u.aim) > 0)
  const angle = (u: Use) => Math.atan2(u.aim![1], u.aim![0])
  const same = (a: Use, b: Use) =>
    distance(a.xy, b.xy) <= SAME.start && Math.cos(angle(a) - angle(b)) >= Math.cos((SAME.turn * Math.PI) / 180)
  const total = roundCount(all)
  const found: Wall[] = []
  const { long, wide } = SIZES[WALL]!
  let left = all
  while (left.length > 0 && found.length < MOST_WALLS) {
    const groups = left.map((u) => ({ u, mine: left.filter((other) => same(u, other)) }))
    const { u, mine } = groups.reduce((a, b) => (b.mine.length > a.mine.length ? b : a))
    const rounds = roundCount(mine)
    if (rounds < 2 || rounds / total < 0.05) break
    const [x, y] = [Math.cos(angle(u)), Math.sin(angle(u))]
    const point = (ahead: number, aside: number): XY => [u.xy[0] + (x * ahead - y * aside) * METER, u.xy[1] + (y * ahead + x * aside) * METER]
    found.push({ corners: [point(0, -wide / 2), point(long, -wide / 2), point(long, wide / 2), point(0, wide / 2)], uses: mine, rounds, share: rounds / total })
    left = left.filter((other) => !mine.includes(other))
  }
  return found
}
