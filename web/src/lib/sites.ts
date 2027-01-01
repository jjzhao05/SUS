import type { OddsRound, Round, SiteName } from '../data/types.ts'
import { showUps, type Sign } from './next.ts'
import { rate, roundsWon, siteResults, type Share, type SiteResult } from './outcomes.ts'
import { inRange, type TimeRange } from './times.ts'

/** The odds file has one item every two seconds. */
const EVERY = 2
/** Early signs shown on the page, the clearest first. */
export const SIGNS_SHOWN = 5

/** When they reached the site they attacked, by round: the last moment it was still where they showed up next. */
export function arrivals(rounds: Pick<OddsRound, 'round' | 'next_site' | 'attack_site'>[]): Map<string, number> {
  return new Map(
    rounds.flatMap(({ round, next_site, attack_site }) => {
      const last = attack_site ? next_site.lastIndexOf(attack_site) : -1
      return last < 0 ? [] : [[round, last * EVERY] as const]
    }),
  )
}

export const signKey = ({ ability, near }: Pick<Sign, 'ability' | 'near'>) => `${ability}.${near}`

export interface SiteShare extends SiteResult {
  rounds: Round[]
  /** When they got there, where that is known. */
  times: number[]
}

/** How often they attack each site, out of the rounds in which they reached one. */
export function siteShares(rounds: Round[], names: SiteName[], arrived: Map<string, number>): SiteShare[] {
  return siteResults(rounds, names).map((result) => {
    const here = rounds.filter((r) => r.attack_site === result.site)
    return { ...result, won: roundsWon(here), rounds: here, times: here.flatMap((r) => arrived.get(r.round) ?? []) }
  })
}

/** The rounds with an attack on a site that fit a sign and a time. */
export function fitting(rounds: Round[], sign: Sign | null, range: TimeRange | null, arrived: Map<string, number>): Round[] {
  const seen = sign && new Set(sign.uses.map((u) => u.round))
  return rounds.filter((r) => {
    if (!r.attack_site || (seen && !seen.has(r.round))) return false
    const t = arrived.get(r.round)
    return !range || (t !== undefined && inRange(t, range))
  })
}

/** The sites attacked most. More than one when they are even. */
export function likeliest(sites: SiteShare[]): SiteName[] {
  const most = Math.max(0, ...sites.map((s) => rate(s.attacked)))
  return most === 0 ? [] : sites.filter((s) => rate(s.attacked) === most).map((s) => s.site)
}

/** In how many of a site's rounds they first showed up at another one. Null when none of them are in the odds file. */
export function elsewhereFirst(rounds: OddsRound[], site: SiteName): Share | null {
  const here = rounds.filter((r) => r.attack_site === site)
  return here.length ? { part: here.filter((r) => showUps(r).length > 1).length, whole: here.length } : null
}
