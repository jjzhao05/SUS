import { SPOT_COUNT, SPOT_RADIUS } from '../config.ts'
import type { MapInfo, SiteName, XY } from '../data/types.ts'
import { CALLOUTS, realign } from './callouts.ts'
import type { Mark } from './marks.ts'

export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])

export interface Spot {
  xy: XY
  radius: number
  /** Different units inside the circle. */
  count: number
}

export interface SpotSize {
  /** Spacing of the points tried as a center. */
  step: number
  radius: number
}

export const PLAYER_SPOT: SpotSize = { step: 250, radius: SPOT_RADIUS }

const EDGE = 0.75

/** The busiest circles that do not overlap, busiest first. */
export function topSpots(marks: Mark[], size: SpotSize, limit = SPOT_COUNT): Spot[] {
  const { step, radius } = size
  const reach = Math.ceil(radius / step)
  const centers = new Map<string, { xy: XY; units: Set<string>; total: number; marks: number }>()
  for (const { xy, unit } of marks) {
    const cx = Math.floor(xy[0] / step)
    const cy = Math.floor(xy[1] / step)
    for (let ix = cx - reach; ix <= cx + reach; ix++) {
      for (let iy = cy - reach; iy <= cy + reach; iy++) {
        const center: XY = [(ix + 0.5) * step, (iy + 0.5) * step]
        const gap = distance(center, xy)
        if (gap > radius) continue
        const key = `${ix},${iy}`
        const found = centers.get(key) ?? { xy: center, units: new Set(), total: 0, marks: 0 }
        found.units.add(unit)
        found.total += gap
        found.marks++
        centers.set(key, found)
      }
    }
  }
  const ranked = [...centers.values()].sort(
    (a, b) =>
      b.units.size - a.units.size ||
      a.total / a.marks - b.total / b.marks ||
      a.xy[0] - b.xy[0] ||
      a.xy[1] - b.xy[1],
  )
  const picked: Spot[] = []
  for (const { xy, units, total, marks } of ranked) {
    if (picked.length === limit) break
    // Skips circles that only touch the marks with their edge.
    if (total / marks > radius * EDGE) continue
    if (picked.every((p) => distance(p.xy, xy) >= 2 * radius)) picked.push({ xy, radius, count: units.size })
  }
  return picked
}

export const siteEntries = (sites: MapInfo['sites']) => Object.entries(sites) as [SiteName, XY][]

/** The closest location name. Close by, but not always the exact area, because we only know each name's center. */
export function describeSpot(xy: XY, map: string): string {
  const names = CALLOUTS[map] ?? []
  let best: { name: string; away: number } | null = null
  for (const { name, xy: at } of names) {
    const away = distance(xy, at)
    if (!best || away < best.away) best = { name, away }
  }
  return best?.name ?? 'Unnamed area'
}

/** Further from a plant zone than this, a site letter stays where the site is listed. */
const ZONE_REACH = 2000

/** Whether a place is on the floor: inside an odd number of wall lines. */
export function onFloor(walls: XY[][], [x, y]: XY): boolean {
  let inside = false
  for (const ring of walls) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[x1, y1], [x2, y2]] = [ring[i]!, ring[j]!]
      if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside
    }
  }
  return inside
}

/** Half the size of a site letter on the smallest map, in game units. */
const LETTER_ROOM = 420

/** The closest place to the middle of a plant zone where a letter fits. Zones can bend around a wall, with the middle inside it. */
function letterPlace(zone: XY[], zones: XY[][]): XY {
  const [xs, ys] = [zone.map(([x]) => x), zone.map(([, y]) => y)]
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const middle: XY = [(x0 + x1) / 2, (y0 + y1) / 2]
  const room = (xy: XY) => (onFloor(zones, xy) ? Math.min(LETTER_ROOM, ...zones.flatMap((ring) => ring.map((a, i) => toLine(xy, a, ring[(i + 1) % ring.length]!)))) : -1)
  const PARTS = 24
  let [best, most, closest] = [middle, room(middle), 0]
  for (let i = 1; i < PARTS; i++) {
    for (let j = 1; j < PARTS; j++) {
      const xy: XY = [x0 + ((x1 - x0) * i) / PARTS, y0 + ((y1 - y0) * j) / PARTS]
      const [free, away] = [room(xy), distance(xy, middle)]
      if (free > most + 1 || (free > most - 1 && away < closest)) [best, most, closest] = [xy, free, away]
    }
  }
  return best
}

/** How far a place is from the line between two others. */
function toLine([x, y]: XY, [ax, ay]: XY, [bx, by]: XY): number {
  const [dx, dy] = [bx - ax, by - ay]
  const along = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - along * dx, y - ay - along * dy)
}

/** Where each site letter goes: in its plant zone when we have one. */
export function siteLetters(info: MapInfo, zones: XY[][], map: string): { name: SiteName; xy: XY; zone: XY[] | null }[] {
  // A hole in a zone is not a zone.
  const whole = zones.filter((ring) => !zones.some((other) => other !== ring && ring.every((xy) => onFloor([other], xy))))
  const places = whole.map((zone) => ({ zone, xy: letterPlace(zone, zones) }))
  return siteEntries(info.sites).map(([name, listed]) => {
    const site = realign(listed, map)
    const [near] = [...places].sort((a, b) => distance(a.xy, site) - distance(b.xy, site))
    return { name, ...(near && distance(near.xy, site) < ZONE_REACH ? near : { xy: site, zone: null }) }
  })
}
