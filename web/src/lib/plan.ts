import { LEAGUE_ROUNDS, PLAN_CERTAINTY, PLAN_GAP, PLAN_ROUNDS, UNUSUAL } from '../config.ts'
import type { AbilityUse, Habits, OperatorEntry, Round, Side, SiteName, XY } from '../data/types.ts'
import { kindOf, KINDS, type Kind } from './abilities.ts'
import { inRounds } from './filters.ts'
import { standsOut, type League } from './league.ts'
import { operatorRoundMarks, operatorRounds, roundMarks } from './marks.ts'
import { readable } from './names.ts'
import { counters, holdTimes, inSpot, rate, roundsOf, siteResults, WINDOWS, type Share, type SiteResult } from './outcomes.ts'
import type { ReportParams } from './params.ts'
import { describeSpot, PLAYER_SPOT, topSpots, type Spot } from './spots.ts'
import { outOf, percent } from './stats.ts'

export interface Suggestion {
  /** What to do. */
  text: string
  /** The numbers behind it. */
  evidence: string
  /** Where the Habits page shows the same thing. */
  link: Partial<ReportParams> | null
  /** The agent it is about, when there is one. */
  agent?: string
  /** The site or spot it is about, when there is one. */
  at?: SiteName | XY
}

export interface KindRow {
  kind: Kind
  /** Used most often from the top spot. */
  ability: string
  agent: string
  place: string
  /** Rounds with this kind of ability used from there. */
  rounds: number
  /** Rounds with this kind of ability anywhere. */
  whole: number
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
  kinds: KindRow[]
  /** What the map shows: traps on defense, smokes on attack, or the first kind they do use. */
  shown: { kind: Kind; uses: AbilityUse[]; spots: Spot[] } | null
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

function weaponTip(entries: OperatorEntry[], map: string, side: Side): Suggestion[] {
  const total = operatorRounds(entries)
  const [spot] = topSpots(operatorRoundMarks(entries), PLAYER_SPOT)
  if (!spot || total < PLAN_ROUNDS) return []
  const times = holdTimes(entries, spot)
  const busiest = times.reduce((a, b, i) => (b.whole >= PLAN_ROUNDS && rate(b) > rate(times[a]!) ? i : a), 0)
  const best = times[busiest]!
  if (best.whole < PLAN_ROUNDS) return []
  const place = describeSpot(spot.xy, map)
  return [
    {
      text: `Watch for the Operator at ${place}, ${WINDOWS[busiest]!.label}`,
      evidence: `There in ${share(best.part, best.whole)} with the Operator.`,
      link: { view: 'operator', side, where: 'stood', spot: 1 },
      agent: mostCommon(entries.filter((e) => e.positions.some(([, x, y]) => inSpot(spot, [x, y]))).map((e) => e.agent)),
      at: spot.xy,
    },
  ]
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

export function sidePlan(habits: Habits, rounds: Round[], map: string, side: Side, siteNames: SiteName[], league: League | null = null): SidePlan {
  const mine = rounds.filter((r) => r.side === side)
  const uses = inRounds(habits.abilities, mine)
  const sites = siteResults(mine, siteNames)
  const suggestions: Suggestion[] = []
  const othersWin = (site: SiteName) => {
    const won = league?.sites(side, site).won
    return won && won.whole >= LEAGUE_ROUNDS ? ` Other teams win ${percent(won.part, won.whole)} there.` : ''
  }

  const found = KINDS.filter((k) => k !== 'other').flatMap((kind) => {
    const ofKind = uses.filter((u) => kindOf(u.ability) === kind)
    const spots = topSpots(roundMarks(ofKind), PLAYER_SPOT)
    if (!spots[0]) return []
    const there = ofKind.filter((u) => inSpot(spots[0]!, u.cast_xy))
    const ability = mostCommon(there.map((u) => u.ability))
    const row: KindRow = {
      kind,
      ability,
      agent: mostCommon(there.filter((u) => u.ability === ability).map((u) => u.agent)),
      place: describeSpot(spots[0].xy, map),
      rounds: roundsOf(there, mine).length,
      whole: roundsOf(ofKind, mine).length,
    }
    return [{ row, uses: ofKind, spots }]
  })

  if (side === 'defense') {
    const weak = standout(sites, false)
    if (weak) {
      suggestions.push({
        text: `Attack ${weak.site.site}`,
        evidence: `They won ${share(weak.site.won.part, weak.site.won.whole)} there and ${percent(weak.rest.part, weak.rest.whole)} elsewhere.${othersWin(weak.site.site)}`,
        link: null,
        at: weak.site.site,
      })
    }
    const trapped = found.find((f) => f.row.kind === 'traps')
    const traps = trapped?.row
    if (traps && traps.rounds >= PLAN_ROUNDS) {
      suggestions.push({
        text: `Clear traps near ${traps.place}`,
        evidence: `Placed from there in ${outOf(traps.rounds, traps.whole)} rounds with traps (${percent(traps.rounds, traps.whole)}), most often ${readable(traps.ability)}.`,
        link: { view: 'abilities', kinds: ['traps'], side, where: 'stood', spot: 1 },
        agent: traps.agent,
        at: trapped!.spots[0]!.xy,
      })
    }
  } else {
    const [first] = sites.toSorted((a, b) => b.attacked.part - a.attacked.part)
    if (first && first.attacked.part >= PLAN_ROUNDS && rate(first.attacked) >= 1 / siteNames.length + PLAN_GAP) {
      suggestions.push({
        text: `Expect ${first.site}`,
        evidence: `They attacked it in ${share(first.attacked.part, first.attacked.whole)}.`,
        link: null,
        at: first.site,
      })
    }
    const strong = standout(sites, true)
    if (strong) {
      suggestions.push({
        text: `Strengthen ${strong.site.site}`,
        evidence: `They won ${share(strong.site.won.part, strong.site.won.whole)} there and ${percent(strong.rest.part, strong.rest.whole)} elsewhere.${othersWin(strong.site.site)}`,
        link: null,
        at: strong.site.site,
      })
    }
  }
  suggestions.push(...weaponTip(inRounds(habits.operators, mine), map, side))
  for (const c of counters(mine, { rounds: PLAN_ROUNDS, certainty: PLAN_CERTAINTY }, 2)) {
    suggestions.push({
      text: `Seen more when they lose: ${readable(c.ability)}`,
      evidence: `Used against them in ${outOf(c.lost.part, c.lost.whole)} losses (${percent(c.lost.part, c.lost.whole)}) and ${outOf(c.won.part, c.won.whole)} wins (${percent(c.won.part, c.won.whole)}).`,
      link: null,
      // Only known when this team has used the ability too.
      agent: habits.abilities.find((u) => u.ability === c.ability)?.agent,
    })
  }

  const wanted = found.find((f) => f.row.kind === (side === 'defense' ? 'traps' : 'smokes')) ?? found[0]
  return {
    side,
    rounds: mine,
    sites,
    suggestions,
    unusual: league ? unusual(uses, mine, map, side, league) : [],
    kinds: found.map((f) => f.row),
    shown: wanted ? { kind: wanted.row.kind, uses: wanted.uses, spots: wanted.spots } : null,
  }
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

