import type { AbilityUse, Habits, MapInfo, MapShape, OperatorTargetsFile, SiteName, XY } from '../data/types.ts'
import { kindOf } from './abilities.ts'
import { inRounds, selectSample, type Sample } from './filters.ts'
import { castMarks, operatorHits, roundMarks, type Mark } from './marks.ts'
import { mostCommonSite } from './next.ts'
import { inSpot, siteResults, type SiteResult } from './outcomes.ts'
import type { ReportParams } from './params.ts'
import { mostCommon, sidePlan, type Suggestion } from './plan.ts'
import { describeSpot, distance, PLAYER_SPOT, siteLetters, topSpots } from './spots.ts'

export type PinType = 'smoke' | 'trap' | 'operator'

/** The place with the most smokes, traps or Operator kills. */
export interface Pin {
  type: PinType
  xy: XY
  place: string
  /** The ability used most from here, or "operator". */
  icon: string
  /** Smokes used, traps placed, or kills. */
  times: number
  /** For the Operator: one real shot from here, from the shooter to the player who was hit. */
  shot: [from: XY, to: XY] | null
}

export interface Site {
  name: SiteName
  xy: XY
  /** The corners of its plant zone. Null when nobody recorded one. */
  zone: [min: XY, max: XY] | null
}

/** Everything the home page shows about one team on one map. */
export interface HomeView {
  sample: Sample
  heat: Mark[]
  pins: Pin[]
  sites: Site[]
  odds: SiteResult[]
  /** The site they attack most. */
  common: SiteName | null
  plan: (Suggestion & { xy: XY | null })[]
}

/** Whether a straight line goes through a wall. The map has no heights, so a shot over a low wall counts too. */
export function crossesWall([a, b]: [XY, XY], walls: XY[][]): boolean {
  const side = (p: XY, q: XY, r: XY) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  return walls.some((ring) =>
    ring.some((c, i) => {
      const d = ring[(i + 1) % ring.length]!
      return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)
    }),
  )
}

function abilityPin(type: PinType, uses: AbilityUse[], map: string): Pin[] {
  const [spot] = topSpots(roundMarks(uses), PLAYER_SPOT, 1)
  if (!spot) return []
  const here = uses.filter((u) => inSpot(spot, u.cast_xy))
  return [{ type, xy: spot.xy, place: describeSpot(spot.xy, map), icon: mostCommon(here.map((u) => u.ability)), times: here.length, shot: null }]
}

const PLAN_SHOWN = 3

export function homeView(
  habits: Habits,
  map: string,
  { matches, side }: Pick<ReportParams, 'matches' | 'side'>,
  info: MapInfo,
  shape: MapShape | null,
  targets: OperatorTargetsFile | null,
): HomeView {
  const sample = selectSample(habits, map, matches, side)
  const uses = inRounds(habits.abilities, sample.rounds)
  const walls = shape?.walls ?? []

  const kills = operatorHits(inRounds(habits.operators, sample.rounds), targets).hits.filter((h) => h.kill)
  const [nest] = topSpots(kills.map((h, i) => ({ xy: h.xy, unit: String(i) })), PLAYER_SPOT, 1)
  const fromNest = nest ? kills.filter((h) => inSpot(nest, h.xy)) : []
  const shot = fromNest
    .flatMap((h): [XY, XY][] => (h.target_xy ? [[h.xy, h.target_xy]] : []))
    .filter((line) => !crossesWall(line, walls))
    .sort((a, b) => distance(...b) - distance(...a))[0]

  const letters = siteLetters(info, shape?.plants ?? [], map)
  const sites = letters.map(({ name, xy }): Site => {
    const ring = shape?.plants.find((r) => {
      const [[x0, y0], [x1, y1]] = corners(r)
      return distance([(x0 + x1) / 2, (y0 + y1) / 2], xy) < 1
    })
    return { name, xy, zone: ring ? corners(ring) : null }
  })

  const attacks = selectSample(habits, map, matches, 'attack').rounds
  const names = letters.map((s) => s.name)
  const plans = (side === 'both' ? (['defense', 'attack'] as const) : [side]).map((s) => sidePlan(habits, sample.rounds, map, s, names).suggestions)
  // One from each side in turn, with the ones that have a place on the map first.
  const inTurn = Array.from({ length: Math.max(...plans.map((p) => p.length)) }, (_, i) => plans.flatMap((p) => p[i] ?? [])).flat()
  const placed = inTurn.map((s) => ({ ...s, xy: typeof s.at === 'string' ? (sites.find((site) => site.name === s.at)?.xy ?? null) : (s.at ?? null) }))
  const plan = placed
    .filter((s, i) => !s.xy || placed.slice(0, i).every((other) => !other.xy || distance(other.xy, s.xy!) > PLAYER_SPOT.radius))
    .sort((a, b) => Number(!a.xy) - Number(!b.xy))
    .slice(0, PLAN_SHOWN)

  return {
    sample,
    heat: castMarks(uses),
    pins: [
      ...abilityPin('smoke', uses.filter((u) => kindOf(u.ability) === 'smokes'), map),
      ...abilityPin('trap', uses.filter((u) => kindOf(u.ability) === 'traps'), map),
      ...(nest
        ? [{ type: 'operator' as const, xy: shot?.[0] ?? nest.xy, place: describeSpot(nest.xy, map), icon: 'operator', times: fromNest.length, shot: shot ?? null }]
        : []),
    ],
    sites,
    odds: siteResults(attacks, names),
    common: mostCommonSite(attacks),
    plan,
  }
}

function corners(ring: XY[]): [XY, XY] {
  const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)]
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]
}
