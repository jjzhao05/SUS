import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { MapInfo, OddsRound, Outcome, SiteName, XY } from '../src/data/types.ts'
import { agentFile } from '../src/lib/names.ts'
import { checkModel, earlySigns, mostCommonSite, showUps, switches } from '../src/lib/next.ts'
import { round, use } from './fixtures.ts'

const info: MapInfo = { sites: { A: [0, 0], B: [5000, 0] }, bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } }
const [atA, atB]: XY[] = [[100, 0], [4900, 0]]
const attacks = (sites: string) =>
  [...sites].map((s, i) => ({ ...round('1', 'beta', i, 'attack'), attack_site: s === '-' ? null : (s as SiteName) }))

describe('most likely site', () => {
  it('counts attacks and ignores rounds without one', () => {
    expect(mostCommonSite(attacks('BBA--'))).toBe('B')
    expect(mostCommonSite(attacks('BA'))).toBe('A')
    expect(mostCommonSite(attacks('--'))).toBeNull()
  })
})

describe('early signs', () => {
  // Usual for A is 5 of 10.
  const rounds = attacks('AAAAABBBBB')
  const cast = (i: number, extra = {}) => use(rounds[i]!, 'p1', 'omen', 'paranoia', { cast_xy: atA, ...extra })
  const signs = (uses: ReturnType<typeof cast>[]) => earlySigns(rounds, uses, info, 'beta')
  const five = [0, 1, 2, 3, 4]

  it('finds an ability that goes with a site, counting each round once', () => {
    const [sign, ...rest] = signs([...five.map((i) => cast(i)), cast(0, { t: 12 })])
    expect(rest).toEqual([])
    expect(sign).toMatchObject({ ability: 'paranoia', near: 'A', site: 'A', seen: { part: 5, whole: 5 }, usual: { part: 5, whole: 10 }, estimated: false })
    expect(sign!.uses).toHaveLength(6)
  })
  it('can point to another site than the closest one', () => {
    expect(signs(five.map((i) => cast(i, { cast_xy: atB })))).toMatchObject([{ near: 'B', site: 'A' }])
  })
  it('groups smokes and walls by their estimated landing spot', () => {
    const [sign] = signs(five.map((i) => cast(i, { landing_estimate_xy: atB })))
    expect(sign).toMatchObject({ near: 'B', estimated: true })
    expect(sign!.uses[0]!.xy).toEqual(atB)
  })
  it('leaves out few rounds, late uses, setups, small differences and unclear ones', () => {
    expect(signs(five.slice(1).map((i) => cast(i)))).toEqual([])
    expect(signs(five.map((i) => cast(i, { t: 20 })))).toEqual([])
    expect(signs(five.map((i) => cast(i, { t: -3, phase: 'before' })))).toEqual([])
    // 4 of 7 is 7 points above usual, and 4 of 6 is 17 points above but only 1.3 standard errors.
    expect(signs([0, 1, 2, 3, 5, 6, 7].map((i) => cast(i)))).toEqual([])
    expect(signs([0, 1, 2, 3, 5, 6].map((i) => cast(i)))).toEqual([])
  })
  it('needs other rounds to compare with', () => {
    expect(signs(rounds.map((_, i) => cast(i)))).toEqual([])
  })
})

const odds = (next: string, attack: SiteName | null, extra: Partial<OddsRound> = {}): OddsRound => {
  const next_site = [...next].map((s) => (s === '-' ? 'nowhere' : s) as Outcome)
  return {
    round: next,
    side: 'attack',
    split: 'test',
    attack_site: attack,
    next_site,
    mid_round: next_site.map(() => 1),
    odds: { A: next_site.map(() => 0.3), B: next_site.map(() => 0.2), nowhere: next_site.map(() => 0.5) },
    ...extra,
  }
}

describe('switches', () => {
  it('lists show-ups in order and ends with the attacked site', () => {
    expect(showUps(odds('AABB-', 'B'))).toEqual(['A', 'B'])
    expect(showUps(odds('AA--', 'B'))).toEqual(['A', 'B'])
  })
  it('counts a round once, and compares each move with all show-ups at the first site', () => {
    const found = switches([odds('AB', 'B'), odds('AA', 'A'), odds('BB', 'B'), odds('CAB', 'B'), odds('--', null)])
    expect(found.any).toEqual({ part: 2, whole: 4 })
    expect(found.pairs).toEqual([
      { from: 'A', to: 'B', part: 2, whole: 3 },
      { from: 'C', to: 'B', part: 1, whole: 1 },
    ])
  })
})

describe('model check', () => {
  it('compares the top site with the next show-up, only at mid-round moments before one', () => {
    const rounds = [odds('AAB-', 'B'), odds('AB', 'B', { mid_round: [0, 1] }), odds('A', 'A', { mid_round: [0] })]
    expect(checkModel(rounds, 'B')).toEqual({ unseen: true, rounds: 2, model: { part: 2, whole: 4 }, guess: { part: 2, whole: 4 } })
  })
  it('only uses matches the model never saw, and says so when there are none', () => {
    const train = odds('AAAA', 'A', { split: 'train' })
    expect(checkModel([train, odds('B', 'B')], 'A')).toMatchObject({ unseen: true, model: { part: 0, whole: 1 } })
    expect(checkModel([train], 'A')).toMatchObject({ unseen: false, rounds: 1, model: { part: 4, whole: 4 } })
    expect(checkModel([], 'A')).toBeNull()
  })
})

describe('agent pictures', () => {
  const pictures = new Set(readdirSync(new URL('../src/assets/agents/', import.meta.url)))
  it('finds a picture from any spelling of the name', () => {
    for (const name of ['KAY/O', 'kay/o', 'Omen', 'omen']) expect(pictures.has(`${agentFile(name)}.png`)).toBe(true)
    expect(pictures.has(`${agentFile('brand-new-agent')}.png`)).toBe(false)
  })
})
