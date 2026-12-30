import type { AbilityUse, Habits, OperatorEntry, Round, SiteName, XY } from '../data/types.ts'
import { kindOf, type Kind } from './abilities.ts'
import { distance, type Spot } from './spots.ts'

/** A number of rounds out of a larger number. */
export interface Share {
  part: number
  whole: number
}
export const rate = ({ part, whole }: Share) => (whole > 0 ? part / whole : 0)

export const roundsWon = (rounds: Round[]): Share => ({ part: rounds.filter((r) => r.won).length, whole: rounds.length })

export interface SiteResult {
  site: SiteName
  /** Rounds in which this site was attacked, out of all rounds with an attack on a site. */
  attacked: Share
  /** How many of those this team won. */
  won: Share
}

export function siteResults(rounds: Round[], sites: SiteName[]): SiteResult[] {
  const hit = rounds.filter((r) => r.attack_site !== null)
  return sites.toSorted().map((site) => {
    const here = hit.filter((r) => r.attack_site === site)
    return { site, attacked: { part: here.length, whole: hit.length }, won: roundsWon(here) }
  })
}

/** The rounds that at least one entry belongs to, in the order given. */
export function roundsOf(entries: { round: string }[], rounds: Round[]): Round[] {
  const ids = new Set(entries.map((e) => e.round))
  return rounds.filter((r) => ids.has(r.round))
}

export const inSpot = (spot: Spot, xy: XY) => distance(spot.xy, xy) <= spot.radius

/** Time windows in seconds since the round started. */
export const WINDOWS = [
  { value: '0-20', label: '0–20s', from: 0, to: 20 },
  { value: '20-40', label: '20–40s', from: 20, to: 40 },
  { value: '40+', label: '40s+', from: 40, to: Infinity },
] as const
export type TimeWindow = (typeof WINDOWS)[number]['value']

export const inWindow = (t: number, window: TimeWindow) => {
  const { from, to } = WINDOWS.find((w) => w.value === window)!
  return t >= from && t < to
}

/** For each window: in how many of the weapon's rounds someone was at this spot with it. */
export function holdTimes(entries: OperatorEntry[], spot: Spot): Share[] {
  return WINDOWS.map(({ value }) => {
    const alive = new Set<string>()
    const there = new Set<string>()
    for (const { round, had_at_start, positions } of entries) {
      if (!had_at_start) continue
      for (const [t, x, y] of positions) {
        if (!inWindow(t, value)) continue
        alive.add(round)
        if (inSpot(spot, [x, y])) there.add(round)
      }
    }
    return { part: there.size, whole: alive.size }
  })
}

/** Rounds in which someone took the weapon onto ground that attackers usually hold. */
export function forwardRounds(entries: OperatorEntry[], isForward: (xy: XY) => boolean | null): Share {
  const seen = entries.filter((e) => e.had_at_start && e.positions.length > 0)
  const forward = seen.filter((e) => e.positions.some(([, x, y]) => isForward([x, y]) === true))
  return { part: new Set(forward.map((e) => e.round)).size, whole: new Set(seen.map((e) => e.round)).size }
}

export interface Carrier {
  player: string
  agent: string
  rounds: number
  kills: number
  won: Share
}

/** Who has the weapon at the start of a round, most often first. */
export function carriers(entries: OperatorEntry[], rounds: Round[]): Carrier[] {
  const found = new Map<string, OperatorEntry[]>()
  for (const entry of entries) {
    const key = `${entry.player}|${entry.agent}`
    found.set(key, [...(found.get(key) ?? []), entry])
  }
  return [...found.values()]
    .map((mine): Carrier => {
      const { player, agent } = mine[0]!
      const started = mine.filter((e) => e.had_at_start)
      return {
        player,
        agent,
        rounds: started.length,
        kills: mine.reduce((n, e) => n + e.shots.filter((s) => s.kill).length, 0),
        won: roundsWon(roundsOf(started, rounds)),
      }
    })
    .sort((a, b) => b.rounds - a.rounds || b.kills - a.kills || a.player.localeCompare(b.player))
}

export interface MatchCarriers {
  series: string
  opponent: string
  date: string
  /** Rounds on this map and side. */
  rounds: number
  players: { player: string; rounds: number }[]
}

/** Who had the weapon in each match, newest first. Shows whether it moves between players. */
export function carriersByMatch(entries: OperatorEntry[], rounds: Round[], habits: Habits): MatchCarriers[] {
  const seriesOf = new Map(rounds.map((r) => [r.round, r.series]))
  return habits.series
    .flatMap(({ id, opponent_name, date }): MatchCarriers[] => {
      const played = rounds.filter((r) => r.series === id).length
      if (played === 0) return []
      const counts = new Map<string, number>()
      for (const e of entries) {
        if (e.had_at_start && seriesOf.get(e.round) === id) counts.set(e.player, (counts.get(e.player) ?? 0) + 1)
      }
      const players = [...counts].map(([player, n]) => ({ player, rounds: n })).sort((a, b) => b.rounds - a.rounds)
      return [{ series: id, opponent: opponent_name, date, rounds: played, players }]
    })
    .reverse()
}

/** Bars of this many seconds, with everything late in the last one. */
export const BAR_SECONDS = 10
export const BARS = 10

/** How often something happened in each stretch of the round, up to the plant. */
export function timeline(times: number[]): number[] {
  const bars = Array.from({ length: BARS }, () => 0)
  for (const t of times) if (t >= 0) bars[Math.min(BARS - 1, Math.floor(t / BAR_SECONDS))]!++
  return bars
}

export const TOGETHER_SECONDS = 5

/** What teammates and the player use within a few seconds of this ability. Each use counts another ability once. */
export function usedTogether(uses: AbilityUse[], all: AbilityUse[], ability: string, limit = 3): (Share & { ability: string })[] {
  const live = uses.filter((u) => u.phase !== 'before')
  const byRound = Map.groupBy(all.filter((u) => u.phase !== 'before'), (u) => u.round)
  const counts = new Map<string, number>()
  for (const use of live) {
    const near = new Set(
      byRound.get(use.round)?.filter((o) => o.ability !== ability && Math.abs(o.t - use.t) <= TOGETHER_SECONDS).map((o) => o.ability),
    )
    for (const other of near) counts.set(other, (counts.get(other) ?? 0) + 1)
  }
  return [...counts]
    // Once is a coincidence.
    .filter(([, part]) => part > 1)
    .map(([other, part]) => ({ ability: other, part, whole: live.length }))
    .sort((a, b) => b.part - a.part || a.ability.localeCompare(b.ability))
    .slice(0, limit)
}

/** How many standard errors apart two shares are. */
export function certainty(a: Share, b: Share): number {
  const all = (a.part + b.part) / (a.whole + b.whole)
  const error = Math.sqrt(all * (1 - all) * (1 / a.whole + 1 / b.whole))
  return error > 0 ? (rate(a) - rate(b)) / error : 0
}

export interface Counter {
  ability: string
  kind: Kind
  /** Rounds this team lost in which the other team used it, out of all rounds lost. */
  lost: Share
  won: Share
}

/** Abilities other teams used clearly more often in the rounds this team lost. */
export function counters(rounds: Round[], least: { rounds: number; certainty: number }, limit = 3): Counter[] {
  const known = rounds.filter((r) => r.usedAgainst)
  const [won, lost] = [known.filter((r) => r.won), known.filter((r) => !r.won)]
  if (won.length < least.rounds || lost.length < least.rounds) return []
  const share = (list: Round[], ability: string): Share => ({
    part: list.filter((r) => r.usedAgainst!.includes(ability)).length,
    whole: list.length,
  })
  return [...new Set(lost.flatMap((r) => r.usedAgainst!))]
    .map((ability): Counter => ({ ability, kind: kindOf(ability), lost: share(lost, ability), won: share(won, ability) }))
    .filter((c) => c.kind !== 'other' && c.lost.part >= least.rounds && certainty(c.lost, c.won) >= least.certainty)
    .sort((a, b) => rate(b.lost) - rate(b.won) - (rate(a.lost) - rate(a.won)))
    .slice(0, limit)
}
