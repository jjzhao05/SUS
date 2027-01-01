import type { LeagueFile, Side, SiteName, XY } from '../data/types.ts'
import { kindOf, type Kind } from './abilities.ts'
import { certainty, rate, type Share } from './outcomes.ts'
import type { ReportParams, SideFilter } from './params.ts'
import type { Spot } from './spots.ts'
import { inRange, type TimeRange } from './times.ts'

const PHASES = ['before', 'during', 'after'] as const
const ROUNDING = 10
const SIDES: Side[] = ['attack', 'defense']

export interface AbilityQuery {
  side: SideFilter
  /** One ability, or every ability of these kinds. */
  ability: string | null
  kinds: readonly Kind[]
  when: ReportParams['when']
}

/** What every other team did on one map. */
export interface League {
  /** Of their rounds with these abilities, how many had one used from this spot. */
  abilityAt: (query: AbilityQuery, spot: Spot) => Share
  /** Of their rounds with this weapon, how many had it at this spot. */
  weaponAt: (weapon: 'operator' | 'odin', side: SideFilter, time: TimeRange | null, spot: Spot) => Share
  /** Of their defense rounds with this weapon, how many had it on ground that attackers usually hold. */
  weaponForward: (weapon: 'operator' | 'odin') => Share
  sites: (side: Side, site: SiteName) => { attacked: Share; won: Share }
  /** Null when nobody goes there early in a round. */
  isForward: (xy: XY) => boolean | null
}

/** Leaves out the team that is being compared. */
export function openLeague(file: LeagueFile, team: string): League {
  const me = file.teams.indexOf(team)
  const counts = file.rounds.map(([t]) => t !== me)
  const fits = (round: number, side: SideFilter) => counts[round]! && (side === 'both' || SIDES[file.rounds[round]![1]] === side)
  const kinds = file.abilities.map(kindOf)
  const ground = new Map(file.ground.cells.map(([x, y, forward]) => [`${x},${y}`, forward === 1]))
  const isForward = ([x, y]: XY) => ground.get(`${Math.floor(x / file.ground.step)},${Math.floor(y / file.ground.step)}`) ?? null

  const near = (spot: Spot, x: number, y: number) => Math.hypot(x * ROUNDING - spot.xy[0], y * ROUNDING - spot.xy[1]) <= spot.radius
  const weapon = (name: 'operator' | 'odin', side: SideFilter, time: TimeRange | null, there: (x: number, y: number) => boolean): Share => {
    const rows = file[name]
    const [some, here] = [new Set<number>(), new Set<number>()]
    for (let i = 0; i < rows.length; i += 4) {
      const round = rows[i]!
      if (!fits(round, side) || !inRange(rows[i + 1]!, time)) continue
      some.add(round)
      if (there(rows[i + 2]!, rows[i + 3]!)) here.add(round)
    }
    return { part: here.size, whole: some.size }
  }

  return {
    abilityAt({ side, ability, kinds: wantedKinds, when }, spot) {
      const wanted = file.abilities.map((id, i) => (ability ? id === ability : wantedKinds.includes(kinds[i]!)))
      const phase = when === 'all' ? -1 : PHASES.indexOf(when)
      const [some, here] = [new Set<number>(), new Set<number>()]
      const { uses } = file
      for (let i = 0; i < uses.length; i += 5) {
        const round = uses[i]!
        if (!wanted[uses[i + 1]!] || (phase >= 0 && uses[i + 2] !== phase) || !fits(round, side)) continue
        some.add(round)
        if (near(spot, uses[i + 3]!, uses[i + 4]!)) here.add(round)
      }
      return { part: here.size, whole: some.size }
    },
    weaponAt: (name, side, time, spot) => weapon(name, side, time, (x, y) => near(spot, x, y)),
    weaponForward: (name) => weapon(name, 'defense', null, (x, y) => isForward([x * ROUNDING, y * ROUNDING]) === true),
    sites(side, site) {
      const hit = file.rounds.filter(([, , attacked], i) => attacked >= 0 && fits(i, side))
      const here = hit.filter(([, , attacked]) => 'ABC'[attacked] === site)
      return { attacked: { part: here.length, whole: hit.length }, won: { part: here.filter((r) => r[3] === 1).length, whole: here.length } }
    },
    isForward,
  }
}

/** Whether a team clearly does something more often than the rest. */
export const standsOut = (mine: Share, others: Share, bar: { gap: number; certainty: number }) =>
  mine.whole > 0 && others.whole > 0 && rate(mine) - rate(others) >= bar.gap && certainty(mine, others) >= bar.certainty
