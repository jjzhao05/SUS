import { describe, expect, it } from 'vitest'
import type { Outcome, SiteName } from '../src/data/types.ts'
import type { Sign } from '../src/lib/next.ts'
import { DEFAULTS, matchChoices, parseParams, toSearch } from '../src/lib/params.ts'
import { arrivals, elsewhereFirst, fitting, likeliest, siteShares } from '../src/lib/sites.ts'
import { round, use } from './fixtures.ts'

const attacks = (sites: string) =>
  [...sites].map((s, i) => ({ ...round('1', 'beta', i, 'attack'), attack_site: s === '-' ? null : (s as SiteName), won: i === 0 }))
const next = (text: string) => [...text].map((s) => (s === '-' ? 'nowhere' : s) as Outcome)

describe('when they reach a site', () => {
  it('is the last moment the attacked site was still ahead, in steps of two seconds', () => {
    const at = arrivals([
      { round: 'a', next_site: next('AABBB-'), attack_site: 'B' },
      { round: 'never', next_site: next('AA'), attack_site: 'B' },
      { round: 'none', next_site: next('--'), attack_site: null },
    ])
    expect([...at]).toEqual([['a', 8]])
  })
})

describe('site shares', () => {
  const rounds = attacks('AAB-B')
  const ids = rounds.map((r) => r.round)
  const arrived = new Map([[ids[0]!, 10], [ids[1]!, 40], [ids[2]!, 42]])
  it('leaves out rounds without an attack', () => {
    const sites = siteShares(rounds, ['A', 'B'], arrived)
    expect(sites).toMatchObject([
      { site: 'A', attacked: { part: 2, whole: 4 }, won: { part: 1, whole: 2 }, times: [10, 40] },
      { site: 'B', attacked: { part: 2, whole: 4 }, won: { part: 0, whole: 2 }, times: [42] },
    ])
    expect(likeliest(sites)).toEqual(['A', 'B'])
    expect(likeliest(siteShares([], ['A', 'B'], arrived))).toEqual([])
  })
  it('keeps the rounds that fit the sign and the time', () => {
    const sign = { uses: [use(rounds[1]!, 'p1', 'omen', 'paranoia'), use(rounds[2]!, 'p1', 'omen', 'paranoia')] } as Sign
    const fit = (...[s, time]: [Sign | null, { from: number; to: number } | null]) => fitting(rounds, s, time, arrived).map((r) => ids.indexOf(r.round))
    expect(fit(null, null)).toEqual([0, 1, 2, 4])
    expect(fit(sign, null)).toEqual([1, 2])
    // The last round has no known time.
    expect(fit(null, { from: 0, to: Infinity })).toEqual([0, 1, 2])
    expect(fit(sign, { from: 40, to: 42 })).toEqual([1])
  })
  it('counts rounds that began at another site', () => {
    const played = [
      { round: 'x', next_site: next('BA'), attack_site: 'A' as const },
      { round: 'y', next_site: next('AA'), attack_site: 'A' as const },
    ].map((r) => ({ ...r, side: 'attack' as const, split: 'test' as const, odds: {}, mid_round: [] }))
    expect(elsewhereFirst(played, 'A')).toEqual({ part: 1, whole: 2 })
    expect(elsewhereFirst(played, 'B')).toBeNull()
  })
})

describe('links to Sites', () => {
  it('keep the site and the sign, which other pages leave out', () => {
    const shown = { ...DEFAULTS, team: '1', map: 'beta', site: 'A', sign: 'paranoia.B' }
    expect(parseParams(new URLSearchParams(toSearch(shown)))).toEqual(shown)
    expect(matchChoices(shown)).toMatchObject({ map: 'beta', site: null, sign: null })
  })
})
