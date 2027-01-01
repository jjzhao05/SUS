import type { Habits, MapInfo, MapShape, SiteName, XY } from '../data/types.ts'
import { kindOf } from './abilities.ts'
import { abilityUses, areas, exactSpots, heatMarks, toFloor, weaponUses, type Group, type Use } from './exact.ts'
import { inRounds, selectSample, type Sample } from './filters.ts'
import type { Mark } from './marks.ts'
import { mostCommonSite } from './next.ts'
import { siteResults, type SiteResult } from './outcomes.ts'
import type { ReportParams } from './params.ts'
import { BADGE_ROUNDS } from './piles.ts'
import { sidePlan, type Suggestion } from './plan.ts'
import { distance, PLAYER_SPOT, siteLetters } from './spots.ts'

export type PinType = 'smoke' | 'trap' | 'operator'

/** Their busiest spot with smokes, traps or the Operator. */
export interface Pin {
  type: PinType
  xy: XY
  place: string
  /** The ability, or "operator". */
  icon: string
  rounds: number
}

export interface Site {
  name: SiteName
  xy: XY
  /** The corners of its plant zone. Null when nobody recorded one. */
  zone: [min: XY, max: XY] | null
}

export interface HomeSpot {
  group: Group
  /** An ability, or "operator". */
  icon: string
  /** How busy it is next to the busiest one of its kind, from 0 to 1. */
  share: number
}

/** Everything the home page shows about one team on one map. */
export interface HomeView {
  sample: Sample
  heat: Mark[]
  /** The busiest spot of every ability, like on Habits: first the ones with a pin, then the others, busiest first. */
  spots: HomeSpot[]
  pins: Pin[]
  sites: Site[]
  odds: SiteResult[]
  /** The site they attack most. */
  common: SiteName | null
  plan: (Suggestion & { xy: XY | null })[]
}

/** A long wall has no one place, so an icon for it says little. */
const NO_ICON = ['toxic-screen']

const PLAN_SHOWN = 3

export function homeView(
  habits: Habits,
  map: string,
  { matches, side }: Pick<ReportParams, 'matches' | 'side'>,
  info: MapInfo,
  shape: MapShape | null,
): HomeView {
  const sample = selectSample(habits, map, matches, side)
  const uses = inRounds(habits.abilities, sample.rounds)
  const walls = shape?.walls ?? []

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
  const plans = (side === 'both' ? (['defense', 'attack'] as const) : [side]).map((s) => sidePlan({ habits, rounds: sample.rounds, map, info }, s).suggestions)
  // One from each side in turn, with the ones that have a place on the map first.
  const inTurn = Array.from({ length: Math.max(...plans.map((p) => p.length)) }, (_, i) => plans.flatMap((p) => p[i] ?? [])).flat()
  const placed = inTurn.map((s) => ({ ...s, xy: typeof s.at === 'string' ? (sites.find((site) => site.name === s.at)?.xy ?? null) : (s.at ?? null) }))
  const plan = placed
    .filter((s, i) => !s.xy || placed.slice(0, i).every((other) => !other.xy || distance(other.xy, s.xy!) > PLAYER_SPOT.radius))
    .sort((a, b) => Number(!a.xy) - Number(!b.xy))
    .slice(0, PLAN_SHOWN)

  const shown = abilityUses(uses)
  const floor = (xy: XY) => (walls.length > 0 ? toFloor(walls, xy) : xy)
  const grouped = (uses: Use[], iconOf: (group: Group) => string): HomeSpot[] => {
    const groups = areas(exactSpots(uses, map, floor), map, floor).filter((g) => g.rounds >= BADGE_ROUNDS)
    return groups.map((group) => ({ group, icon: iconOf(group), share: group.rounds / groups[0]!.rounds }))
  }
  // Only the spot where they use an ability most, so an icon never stands at a place that is rare for it.
  const abilities = grouped(shown, (g) => g.uses[0]!.ability!).filter((s, i, all) => !NO_ICON.includes(s.icon) && all.findIndex((o) => o.icon === s.icon) === i)
  const busiest: [PinType, HomeSpot | undefined][] = [
    ['smoke', abilities.find((s) => kindOf(s.icon) === 'smokes')],
    ['trap', abilities.find((s) => kindOf(s.icon) === 'traps')],
    // Someone holds an Operator for a whole round, so its rounds can't be compared with those of an ability.
    ['operator', grouped(weaponUses(inRounds(habits.operators, sample.rounds)), () => 'operator')[0]],
  ]
  const pinned = busiest.flatMap(([type, spot]) => (spot ? [{ type, spot }] : []))

  return {
    sample,
    heat: heatMarks(shown, 'exact'),
    spots: [...pinned.map((p) => p.spot), ...abilities.filter((s) => !pinned.some((p) => p.spot === s))],
    pins: pinned.map(({ type, spot: { group, icon } }) => ({ type, icon, xy: group.xy, place: group.place, rounds: group.rounds })),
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
