import { SIGNS } from '../config.ts'
import type { AbilityUse, MapInfo, OddsRound, Round, SiteName, XY } from '../data/types.ts'
import { realign } from './callouts.ts'
import type { Mark } from './marks.ts'
import { certainty, inWindow, rate, type Share } from './outcomes.ts'
import { distance, siteEntries } from './spots.ts'

/** The site attacked most often. A tie goes to the first letter. Null without any attack on a site. */
export function mostCommonSite(rounds: Round[]): SiteName | null {
  const counts = new Map<SiteName, number>()
  for (const { attack_site: site } of rounds) if (site) counts.set(site, (counts.get(site) ?? 0) + 1)
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b))[0]?.[0] ?? null
}

export interface Sign {
  ability: string
  agent: string
  /** The site closest to where it was used, or to where it probably landed. */
  near: SiteName
  /** The site they attacked more often than usual after it. */
  site: SiteName
  seen: Share
  /** The same site in every round. */
  usual: Share
  uses: Mark[]
  /** Whether the places are estimated landing spots. */
  estimated: boolean
}

/** Smokes and walls land away from the player, so their estimated landing spot says more. */
export const placeOf = (use: AbilityUse): XY => use.landing_estimate_xy ?? use.cast_xy

function closestSite(xy: XY, sites: [SiteName, XY][]): SiteName {
  return sites.reduce((a, b) => (distance(xy, b[1]) < distance(xy, a[1]) ? b : a))[0]
}

/** Early abilities after which they attacked one site clearly more often than usual, clearest first. */
export function earlySigns(rounds: Round[], abilities: AbilityUse[], info: MapInfo, map: string): Sign[] {
  const attacked = new Map(rounds.flatMap((r) => (r.attack_site ? [[r.round, r.attack_site] as const] : [])))
  const sites = siteEntries(info.sites).map(([name, xy]): [SiteName, XY] => [name, realign(xy, map)])
  if (sites.length === 0) return []
  const early = abilities.filter((u) => u.phase === 'during' && inWindow(u.t, '0-20') && attacked.has(u.round))
  const groups = Map.groupBy(early, (u) => `${u.ability}|${closestSite(placeOf(u), sites)}`)

  const shareOf = (site: SiteName, among: Iterable<string>): Share => {
    const list = [...among]
    return { part: list.filter((round) => attacked.get(round) === site).length, whole: list.length }
  }
  const all = [...attacked.keys()]
  const found = [...groups].flatMap(([key, uses]) => {
    const seenIn = new Set(uses.map((u) => u.round))
    if (seenIn.size < SIGNS.rounds) return []
    const others = all.filter((round) => !seenIn.has(round))
    // Without other rounds there is nothing to compare with.
    if (others.length === 0) return []
    const best = sites
      .map(([site]) => {
        const seen = shareOf(site, seenIn)
        return { site, seen, usual: shareOf(site, all), sure: certainty(seen, shareOf(site, others)) }
      })
      // The small number is for shares that computers can't store exactly.
      .filter(({ seen, usual, sure }) => rate(seen) - rate(usual) >= SIGNS.gap - 1e-9 && sure >= SIGNS.certainty)
      .sort((a, b) => b.sure - a.sure)[0]
    if (!best) return []
    const { sure, ...sign } = best
    const [ability, near] = key.split('|') as [string, SiteName]
    const marks = uses.map((u, i): Mark => ({ xy: placeOf(u), unit: String(i) }))
    return [{ sure, sign: { ...sign, ability, agent: uses[0]!.agent, near, uses: marks, estimated: uses.some((u) => u.landing_estimate_xy) } }]
  })
  return found.sort((a, b) => b.sure - a.sure).map(({ sign }) => sign)
}

/** The sites they showed up at, in order. The last one is the site they attacked. */
export function showUps({ next_site, attack_site }: Pick<OddsRound, 'next_site' | 'attack_site'>): SiteName[] {
  const steps = next_site.filter((s) => s !== 'nowhere')
  if (attack_site) steps.push(attack_site)
  return steps.filter((s, i) => s !== steps[i - 1])
}

export interface Switches {
  /** Rounds in which they showed up at one site and then attacked another. */
  any: Share
  /** Out of the rounds in which they showed up at the first site. */
  pairs: (Share & { from: SiteName; to: SiteName })[]
}

export function switches(rounds: OddsRound[]): Switches {
  const visited = new Map<SiteName, number>()
  const moved = new Map<string, number>()
  const add = <K>(counts: Map<K, number>, key: K) => counts.set(key, (counts.get(key) ?? 0) + 1)
  let any = 0
  const attacks = rounds.filter((r) => r.attack_site)
  for (const round of attacks) {
    const seen = new Set(showUps(round))
    for (const site of seen) add(visited, site)
    seen.delete(round.attack_site!)
    if (seen.size > 0) any++
    for (const from of seen) add(moved, `${from}${round.attack_site}`)
  }
  const pairs = [...moved]
    .map(([key, part]) => {
      const [from, to] = [...key] as [SiteName, SiteName]
      return { from, to, part, whole: visited.get(from)! }
    })
    .sort((a, b) => b.part - a.part || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  return { any: { part: any, whole: attacks.length }, pairs }
}

export interface ModelCheck {
  /** False when the model learned from these matches, which makes it look better than it is. */
  unseen: boolean
  rounds: number
  model: Share
  /** Always guessing the team's most common site, at the same moments. */
  guess: Share
}

/** How often the model's top site was where they showed up next. Uses matches it never saw when there are any. */
export function checkModel(rounds: OddsRound[], common: SiteName): ModelCheck | null {
  const unseen = rounds.filter((r) => r.split === 'test')
  const checked = unseen.length > 0 ? unseen : rounds
  let [moments, model, guess, used] = [0, 0, 0, 0]
  for (const { odds, mid_round, next_site } of checked) {
    const sites = (Object.keys(odds) as (keyof typeof odds)[]).filter((s): s is SiteName => s !== 'nowhere')
    const before = moments
    next_site.forEach((next, i) => {
      if (!mid_round[i] || next === 'nowhere') return
      moments++
      const top = sites.reduce((a, b) => (odds[b]![i]! > odds[a]![i]! ? b : a))
      if (top === next) model++
      if (common === next) guess++
    })
    if (moments > before) used++
  }
  if (moments === 0) return null
  return { unseen: unseen.length > 0, rounds: used, model: { part: model, whole: moments }, guess: { part: guess, whole: moments } }
}
