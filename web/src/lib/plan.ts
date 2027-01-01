import { LEAGUE_ROUNDS, PLAN_CERTAINTY, PLAN_GAP, PLAN_ROUNDS, UNUSUAL } from '../config.ts'
import type { AbilityUse, Habits, MapInfo, OperatorEntry, Round, Side, SiteName, XY } from '../data/types.ts'
import { kindOf, KINDS, type Kind } from './abilities.ts'
import { inRounds } from './filters.ts'
import { standsOut, type League } from './league.ts'
import { castMarks, operatorRoundMarks, operatorRounds, roundMarks, startedWith, type Mark } from './marks.ts'
import { readable } from './names.ts'
import { earlySigns, placeOf, type Sign } from './next.ts'
import { counters, inSpot, rate, roundsOf, siteResults, type Share, type SiteResult } from './outcomes.ts'
import { describeSpot, distance, PLAYER_SPOT, topSpots } from './spots.ts'
import { outOf, percent } from './stats.ts'
import { fromArrival, middleHalf, type TimeRange } from './times.ts'

export interface Suggestion {
  /** What to do. */
  text: string
  /** The numbers behind it. */
  evidence: string
  /** The site or spot it is about, when there is one. */
  at?: SiteName | XY
  /** When to expect it. Null when the times are too far apart, and left out when there are none. */
  when?: TimeRange | null
  /** Where they did it, one for each time. */
  marks?: Mark[]
  /** The marks are where smokes or walls probably landed. */
  estimated?: boolean
}

export interface Unusual {
  ability: string
  agent: string
  place: string
  mine: Share
  others: Share
}

export interface SidePlan {
  side: Side
  rounds: Round[]
  sites: SiteResult[]
  suggestions: Suggestion[]
  /** What this team does clearly more than others. */
  unusual: Unusual[]
}

export const mostCommon = (values: string[]) => {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]
}

const share = (part: number, whole: number) => `${outOf(part, whole)} rounds (${percent(part, whole)})`

/** The site where this team does worst, or best, compared with the others. Null when the numbers don't support one. */
function standout(sites: SiteResult[], best: boolean) {
  const enough = sites.filter((s) => s.won.whole >= PLAN_ROUNDS)
  if (enough.length < 2) return null
  const [first, ...others] = enough.toSorted((a, b) => (rate(a.won) - rate(b.won)) * (best ? -1 : 1))
  const rest = { part: others.reduce((n, s) => n + s.won.part, 0), whole: others.reduce((n, s) => n + s.won.whole, 0) }
  return Math.abs(rate(first!.won) - rate(rest)) >= PLAN_GAP ? { site: first!, rest } : null
}

/** The real position closest to the middle of a spot. The middle itself can be inside a wall. */
const realPlace = (spot: XY, marks: Mark[]) => marks.reduce((a, b) => (distance(b.xy, spot) < distance(a.xy, spot) ? b : a)).xy

function weaponTip(entries: OperatorEntry[], map: string): Suggestion[] {
  const total = operatorRounds(entries)
  const [spot] = topSpots(operatorRoundMarks(entries), PLAYER_SPOT, 1)
  if (!spot || spot.count < PLAN_ROUNDS) return []
  const there = startedWith(entries).flatMap(({ round, positions }) =>
    positions.filter(([, x, y]) => inSpot(spot, [x, y])).map(([t, x, y]) => ({ round, t, xy: [x, y] as XY })),
  )
  const marks = there.map(({ xy, round }): Mark => ({ xy, unit: round }))
  return [
    {
      text: `Watch for the Operator at ${describeSpot(spot.xy, map)}`,
      evidence: `There in ${share(spot.count, total)} with the Operator.`,
      at: realPlace(spot.xy, marks),
      when: fromArrival(there),
      marks,
    },
  ]
}

/** What they use most from their top spot for one type of ability. */
function topUse(uses: AbilityUse[], rounds: Round[], kind: Kind, map: string) {
  const ofKind = uses.filter((u) => kindOf(u.ability) === kind)
  const [spot] = topSpots(roundMarks(ofKind), PLAYER_SPOT, 1)
  if (!spot || spot.count < PLAN_ROUNDS) return null
  const there = ofKind.filter((u) => inSpot(spot, u.cast_xy))
  return {
    place: describeSpot(spot.xy, map),
    numbers: `${outOf(spot.count, roundsOf(ofKind, rounds).length)} rounds`,
    mostly: readable(mostCommon(there.map((u) => u.ability))),
    tip: { at: realPlace(spot.xy, castMarks(there)), when: middleHalf(there.map((u) => u.t)), marks: castMarks(there) },
  }
}

/** What an early ability says about the site. */
function signTip({ ability, near, site, seen, usual, uses }: Sign): Suggestion {
  const marks = uses.map((u, i): Mark => ({ xy: placeOf(u), unit: String(i) }))
  return {
    text: `${readable(ability)} near ${near} early? Send help to ${site}`,
    evidence: `They then attacked ${site} in ${share(seen.part, seen.whole)}. Usually it's ${percent(usual.part, usual.whole)}.`,
    at: realPlace(topSpots(marks, PLAYER_SPOT, 1)[0]?.xy ?? marks[0]!.xy, marks),
    when: middleHalf(uses.map((u) => u.t)),
    marks,
    estimated: uses.some((u) => u.landing_estimate_xy),
  }
}

/** The top spot of each ability, where it is used from there much more often than by other teams. */
function unusual(uses: AbilityUse[], rounds: Round[], map: string, side: Side, league: League, limit = 3): Unusual[] {
  return [...Map.groupBy(uses.filter((u) => kindOf(u.ability) !== 'other'), (u) => u.ability)]
    .flatMap(([ability, mine]): Unusual[] => {
      const whole = roundsOf(mine, rounds).length
      const [spot] = whole >= PLAN_ROUNDS ? topSpots(roundMarks(mine), PLAYER_SPOT, 1) : []
      if (!spot) return []
      const others = league.abilityAt({ side, ability, kinds: KINDS, when: 'all' }, spot)
      const share = { part: spot.count, whole }
      return others.whole >= LEAGUE_ROUNDS && standsOut(share, others, UNUSUAL) ? [{ ability, agent: mostCommon(mine.map((u) => u.agent)), place: describeSpot(spot.xy, map), mine: share, others }] : []
    })
    .sort((a, b) => rate(b.mine) - rate(b.others) - (rate(a.mine) - rate(a.others)))
    .slice(0, limit)
}

interface PlanData {
  habits: Habits
  rounds: Round[]
  map: string
  info: MapInfo
  league?: League | null
  /** When they reached the site they attacked, by round. */
  arrived?: Map<string, number>
}

const SIGN_TIPS = 2

/** What to do when they are on this side. */
export function sidePlan({ habits, rounds, map, info, league = null, arrived }: PlanData, side: Side): SidePlan {
  const mine = rounds.filter((r) => r.side === side)
  const uses = inRounds(habits.abilities, mine)
  const names = Object.keys(info.sites) as SiteName[]
  const sites = siteResults(mine, names)
  const suggestions: Suggestion[] = []
  const compared = ({ site, rest }: NonNullable<ReturnType<typeof standout>>) => {
    const others = league?.sites(side, site.site).won
    return (
      `They won ${share(site.won.part, site.won.whole)} there and ${percent(rest.part, rest.whole)} elsewhere.` +
      (others && others.whole >= LEAGUE_ROUNDS ? ` Other teams win ${percent(others.part, others.whole)} there.` : '')
    )
  }

  if (side === 'attack') {
    const reached = (site: SiteName) => {
      const times = mine.flatMap((r) => (r.attack_site === site ? (arrived?.get(r.round) ?? []) : []))
      return times.length > 0 ? { when: middleHalf(times) } : {}
    }
    const [first] = sites.toSorted((a, b) => b.attacked.part - a.attacked.part)
    if (first && first.attacked.part >= PLAN_ROUNDS && rate(first.attacked) >= 1 / names.length + PLAN_GAP) {
      suggestions.push({
        text: `Be ready on ${first.site}`,
        evidence: `They attacked it in ${share(first.attacked.part, first.attacked.whole)}.`,
        at: first.site,
        ...reached(first.site),
      })
    }
    suggestions.push(...earlySigns(mine, uses, info, map).slice(0, SIGN_TIPS).map(signTip))
    const strong = standout(sites, true)
    if (strong) suggestions.push({ text: `Strengthen ${strong.site.site}`, evidence: compared(strong), at: strong.site.site, ...reached(strong.site.site) })
  } else {
    const weak = standout(sites, false)
    if (weak) suggestions.push({ text: `Attack ${weak.site.site}`, evidence: compared(weak), at: weak.site.site })
    const traps = topUse(uses, mine, 'traps', map)
    if (traps) {
      suggestions.push({ text: `Clear traps near ${traps.place}`, evidence: `Placed from there in ${traps.numbers} with traps, mostly ${traps.mostly}.`, ...traps.tip })
    }
    const recon = topUse(uses, mine, 'recon', map)
    if (recon) {
      suggestions.push({ text: `Watch for recon from ${recon.place}`, evidence: `From there in ${recon.numbers} with recon, mostly ${recon.mostly}.`, ...recon.tip })
    }
  }
  suggestions.push(...weaponTip(inRounds(habits.operators, mine), map))
  for (const c of counters(mine, { rounds: PLAN_ROUNDS, certainty: PLAN_CERTAINTY }, 2)) {
    suggestions.push({
      text: `Try ${readable(c.ability)} against them`,
      evidence: `Used against them in ${outOf(c.lost.part, c.lost.whole)} losses (${percent(c.lost.part, c.lost.whole)}) and ${outOf(c.won.part, c.won.whole)} wins (${percent(c.won.part, c.won.whole)}).`,
    })
  }
  return { side, rounds: mine, sites, suggestions, unusual: league ? unusual(uses, mine, map, side, league) : [] }
}

export interface PlayerRow {
  player: string
  agents: { agent: string; rounds: number }[]
  rounds: number
}

/** Who played which agent. Rounds in which someone used nothing at all are not counted. */
export function lineup(habits: Habits, rounds: Round[]): PlayerRow[] {
  const found = new Map<string, Map<string, Set<string>>>()
  for (const { player, agent, round } of [...inRounds(habits.abilities, rounds), ...inRounds(habits.operators, rounds)]) {
    const agents = found.get(player) ?? new Map<string, Set<string>>()
    agents.set(agent, (agents.get(agent) ?? new Set()).add(round))
    found.set(player, agents)
  }
  return [...found]
    .map(([player, agents]) => {
      const list = [...agents].map(([agent, ids]) => ({ agent, rounds: ids.size })).sort((a, b) => b.rounds - a.rounds)
      return { player, agents: list, rounds: list.reduce((n, a) => n + a.rounds, 0) }
    })
    .sort((a, b) => b.rounds - a.rounds)
}

