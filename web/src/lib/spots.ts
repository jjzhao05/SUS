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

/** Where each site letter goes: the middle of its plant zone when we have one. */
export function siteLetters(info: MapInfo, zones: XY[][], map: string): { name: SiteName; xy: XY; zone: XY[] | null }[] {
  const middles = zones.map((ring): XY => {
    const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)]
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
  })
  return siteEntries(info.sites).map(([name, listed]) => {
    const site = realign(listed, map)
    const [near] = middles.map((xy, i) => ({ xy, zone: zones[i]! })).sort((a, b) => distance(a.xy, site) - distance(b.xy, site))
    return { name, ...(near && distance(near.xy, site) < ZONE_REACH ? near : { xy: site, zone: null }) }
  })
}
