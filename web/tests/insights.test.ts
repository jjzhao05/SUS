import { describe, expect, it } from 'vitest'
import type { ExtrasFile, LeagueFile, MapInfo, Round, XY } from '../src/data/types.ts'
import { isAimed, kindOf } from '../src/lib/abilities.ts'
import { backtest } from '../src/lib/backtest.ts'
import { withExtras, type TeamFile } from '../src/lib/extras.ts'
import { kindsIn, selectSample, settings } from '../src/lib/filters.ts'
import { openLeague, standsOut } from '../src/lib/league.ts'
import { operatorHits } from '../src/lib/marks.ts'
import { carriers, carriersByMatch, counters, forwardRounds, holdTimes, roundsOf, siteResults, timeline, usedTogether } from '../src/lib/outcomes.ts'
import { DEFAULTS, parseParams, toSearch } from '../src/lib/params.ts'
import { sidePlan } from '../src/lib/plan.ts'
import { spanText } from '../src/lib/times.ts'
import { hold, madeUpHabits, round, use } from './fixtures.ts'

const r1 = round('1', 'beta', 1, 'attack')
const r2 = round('1', 'beta', 2, 'defense')
const spot = { xy: [0, 0] as XY, radius: 1000, count: 0 }

describe('ability groups', () => {
  it('knows the traps coaches care about most, and keeps unknown abilities', () => {
    for (const id of ['trapwire', 'alarmbot', 'shear', 'trademark', 'sonic-sensor']) expect(kindOf(id)).toBe('traps')
    expect(kindOf('brand-new-ability')).toBe('other')
    const uses = [use(r1, 'p1', 'omen', 'paranoia'), use(r1, 'p1', 'cypher', 'trapwire'), use(r1, 'p1', 'sova', 'recon-bolt')]
    expect(kindsIn(uses)).toEqual(['traps', 'recon', 'flashes'])
  })
  it('shows aim only when the ability goes that way', () => {
    expect(isAimed('fault-line')).toBe(true)
    for (const id of ['stars', 'sky-smoke', 'dark-cover', 'orbital-strike']) expect(isAimed(id)).toBe(false)
  })
})

describe('extra data', () => {
  const { odin: _, complete: __, ...base } = madeUpHabits()
  const { phase: ___, ...cast } = use(r1, 'p1', 'cypher', 'trapwire')
  const team: TeamFile = { ...base, abilities: [cast], operators: [hold(r1, 'p1', { shots: [{ t: 5, xy: [0, 0], target: 'x', kill: true }] })] }
  const extras: ExtrasFile = {
    version: 1,
    rounds: { [r1.round]: ['9.01', ['cypher', 'jett'], ['paranoia']] },
    abilities: [
      [r1.round, 0, 'p1', 'cypher', 'trapwire', -12, 5, 6, 0.5, 0.5],
      [r1.round, 1, 'p1', 'cypher', 'trapwire', 80, 5, 6, 0, 0],
      ['unknown_round_1', 0, 'p1', 'cypher', 'trapwire', -12, 5, 6, 0.5, 0.5],
    ],
    shots: [
      ['p1', 'jett', 90, 1, 2, 'y', 3, 4, 1, r1.round],
      ['p2', 'omen', 91, 1, 2, 'y', null, null, 0, r1.round],
    ],
    odin: [['p1', 'sova', 1, [[2, 0, 0]], [[9, 1, 1, 'y', 2, 2]], r2.round]],
  }
  it('works without the file', () => {
    const habits = withExtras(team, null)
    expect(habits).toMatchObject({ complete: false, odin: [], abilities: [{ phase: 'during' }] })
  })
  it('adds setups, everything after the plant and the Odin, and leaves out unknown rounds', () => {
    const habits = withExtras(team, extras)
    expect(habits.abilities.map((a) => a.phase)).toEqual(['during', 'before', 'after'])
    expect(habits.abilities[2]!.aim).toBeNull()
    expect(habits.rounds.find((r) => r.round === r1.round)).toMatchObject({ patch: '9.01', usedAgainst: ['paranoia'] })
    expect(operatorHits(habits.operators)).toMatchObject({ kills: 2, hits: [{ t: 5 }, { t: 90, target_xy: [3, 4] }, { t: 91 }] })
    expect(habits.operators[1]).toMatchObject({ player: 'p2', had_at_start: false })
    expect(habits.odin).toMatchObject([{ side: 'defense', had_at_start: true, shots: [{ kill: true }] }])
    // The team file is not changed, so it can be joined again.
    expect(team.operators[0]!.shots).toHaveLength(1)
  })
  it('filters by patch and team comp before picking the latest matches', () => {
    const habits = withExtras(team, extras)
    expect(settings(habits, 'beta')).toMatchObject({ patches: [{ value: '9.01', count: 1 }], comps: [{ value: 'cypher_jett', name: 'Cypher, Jett' }] })
    const old = selectSample(habits, 'beta', '5', 'both', { patch: '9.01', comp: null })
    expect([old.matches, old.available, old.rounds.map((r) => r.round)]).toEqual([1, 1, [r1.round]])
    expect(selectSample(habits, 'beta', '5', 'both', { patch: null, comp: 'jett_omen' }).rounds).toEqual([])
  })
})

describe('what happened in the rounds', () => {
  const site = (n: number, attack_site: Round['attack_site'], won: boolean, more: Partial<Round> = {}) => ({ ...round('1', 'beta', n, 'defense'), attack_site, won, ...more })
  it('counts attacks and wins for each site, without rounds that had no attack', () => {
    const rounds = [site(1, 'A', true), site(2, 'A', false), site(3, 'B', true), site(4, null, true)]
    expect(siteResults(rounds, ['B', 'A'])).toEqual([
      { site: 'A', attacked: { part: 2, whole: 3 }, won: { part: 1, whole: 2 } },
      { site: 'B', attacked: { part: 1, whole: 3 }, won: { part: 1, whole: 1 } },
    ])
  })
  it('lists each round once', () => {
    expect(roundsOf([use(r1, 'p1', 'a', 'b'), use(r1, 'p2', 'a', 'b')], [r1, r2])).toEqual([r1])
  })
  it('says how often a spot was held in each part of the round', () => {
    const entries = [
      hold(r1, 'p1', { positions: [[0, 0, 0], [10, 0, 0], [30, 5000, 0]] }),
      hold(r2, 'p1', { positions: [[4, 5000, 0], [22, 0, 0]] }),
      hold(r2, 'p2', { had_at_start: false, positions: [[4, 0, 0]] }),
    ]
    expect(holdTimes(entries, spot)).toEqual([{ part: 1, whole: 2 }, { part: 1, whole: 2 }, { part: 0, whole: 0 }])
  })
  it('shows who has the weapon, in total and by match', () => {
    const habits = madeUpHabits()
    const other = round('2', 'beta', 1, 'attack')
    const entries = [hold(r1, 'p1'), hold(r2, 'p1'), hold(other, 'p2'), hold(r1, 'p2', { had_at_start: false, shots: [{ t: 1, xy: [0, 0], target: 'x', kill: true }] })]
    expect(carriers(entries, [r1, r2, other]).map((c) => [c.player, c.rounds, c.kills])).toEqual([['p1', 2, 0], ['p2', 1, 1]])
    expect(carriersByMatch(entries, [r1, r2, other], habits).map((m) => [m.series, m.rounds, m.players])).toEqual([
      ['2', 1, [{ player: 'p2', rounds: 1 }]],
      ['1', 2, [{ player: 'p1', rounds: 2 }]],
    ])
  })
  it('puts late uses in the last bar', () => expect(timeline([0, 9.9, 10, 500, -5])).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 0, 1]))
  it('finds what is used together, but not by coincidence or in setups', () => {
    const at = (r: Round, ability: string, t: number, phase: 'before' | 'during' = 'during') => use(r, 'p1', 'x', ability, { t, phase })
    const all = [at(r1, 'fault-line', 20), at(r1, 'paranoia', 23), at(r1, 'paranoia', 24), at(r1, 'haunt', 40), at(r2, 'fault-line', 20), at(r2, 'paranoia', 16), at(r2, 'haunt', 21), at(r2, 'trapwire', 20, 'before')]
    const uses = all.filter((u) => u.ability === 'fault-line')
    expect(usedTogether(uses, all, 'fault-line')).toEqual([{ ability: 'paranoia', part: 2, whole: 2 }])
  })
  it('names an ability only when losses and wins differ clearly', () => {
    const many = (lostWith: number, wonWith: number) =>
      Array.from({ length: 100 }, (_, i) => site(i, 'A', i >= 50, { usedAgainst: (i < 50 ? i < lostWith : i - 50 < wonWith) ? ['paranoia', 'tailwind'] : [] }))
    const bar = { rounds: 5, certainty: 2.6 }
    expect(counters(many(35, 15), bar)).toMatchObject([{ ability: 'paranoia', lost: { part: 35, whole: 50 }, won: { part: 15, whole: 50 } }])
    expect(counters(many(28, 22), bar)).toEqual([])
    expect(counters(many(35, 15).slice(48, 60), bar)).toEqual([])
  })
})

describe('game plan', () => {
  const rounds = Array.from({ length: 20 }, (_, i): Round => ({ ...round('1', 'beta', i, 'defense'), attack_site: i < 10 ? 'A' : 'B', won: i < 2 || i >= 12 }))
  const traps = rounds.slice(0, 8).map((r) => use(r, 'p1', 'cypher', 'trapwire', { phase: 'before' }))
  const habits = { ...madeUpHabits(), rounds, abilities: traps }
  const info: MapInfo = { bounds: { min: { x: 0, y: 0 }, max: { x: 9000, y: 9000 } }, sites: { A: [0, 0], B: [9000, 9000] } }
  it('says what to do when they attack, and when', () => {
    const attacks = Array.from({ length: 20 }, (_, i): Round => ({ ...round('1', 'beta', i, 'attack'), attack_site: i < 14 ? 'A' : 'B', won: i < 12 }))
    const early = attacks.slice(13).map((r) => use(r, 'p1', 'omen', 'paranoia', { t: 8, cast_xy: [8000, 8000] }))
    const held = attacks.slice(0, 7).map((r, i) => hold(r, 'p2', { positions: [[5, 9000, 0], [20 + i, 3000, 3000], [60, 3000, 3000]] }))
    const arrived = new Map(attacks.map((r, i) => [r.round, i < 14 ? 40 + i : i * 10]))
    const { suggestions } = sidePlan({ habits: { ...habits, rounds: attacks, abilities: early, operators: held }, rounds: attacks, map: 'beta', info, arrived }, 'attack')
    expect(suggestions.map((s) => [s.text, s.when && spanText(s.when)])).toEqual([
      ['Be ready on A', '0:43–0:50'],
      ['Paranoia near B early? Send help to B', '0:08'],
      ['Strengthen A', '0:43–0:50'],
      ['Watch for the Operator at Unnamed area', expect.stringMatching(/^From/)],
    ])
    expect(suggestions[1]!.evidence).toBe("They then attacked B in 6 of 7 rounds (86%). Usually it's 30%.")
  })
  it('points to the weakest site and the traps, with the numbers', () => {
    const plan = sidePlan({ habits, rounds, map: 'beta', info }, 'defense')
    expect(plan.suggestions.map((s) => s.text)).toEqual(['Attack A', 'Clear traps near Unnamed area'])
    expect(plan.suggestions[0]!.evidence).toBe('They won 2 of 10 rounds (20%) there and 80% elsewhere.')
    expect(plan.suggestions[1]).toMatchObject({ evidence: 'Placed from there in 8 of 8 rounds with traps, mostly Trapwire.', when: { from: 10, to: 10 } })
  })
  it('suggests nothing without enough rounds', () => {
    expect(sidePlan({ habits, rounds: rounds.slice(8, 12), map: 'beta', info }, 'defense').suggestions).toEqual([])
  })
})

describe('links to the new filters', () => {
  it('survive a round trip, and only keep what the view uses', () => {
    const weapon = { ...DEFAULTS, team: '1', view: 'odin' as const, time: { from: 0, to: 20 }, patch: '11.00', comp: 'jett_kay/o_omen', where: 'stood' as const, spot: 2, hits: true }
    expect(parseParams(new URLSearchParams(toSearch(weapon)))).toEqual(weapon)
    const ability = { ...DEFAULTS, kinds: ['traps' as const], when: 'before' as const, where: 'stood' as const, spot: 1 }
    expect(parseParams(new URLSearchParams(toSearch(ability)))).toEqual(ability)
    const exact = { ...DEFAULTS, kinds: ['traps' as const, 'recon' as const], players: ['7', '9'], where: 'landed' as const, time: { from: -Infinity, to: 15 } }
    expect(parseParams(new URLSearchParams(toSearch(exact)))).toEqual(exact)
    const nobody = { ...DEFAULTS, kinds: [], players: [], where: 'exact' as const, spot: 1, time: { from: 100, to: Infinity } }
    expect(parseParams(new URLSearchParams(toSearch(nobody)))).toEqual(nobody)
    expect(parseParams(new URLSearchParams('kind=x&when=y&time=z&spot=9&where=q'))).toEqual(DEFAULTS)
  })
  it('still understands links from before', () => {
    const old = (search: string) => parseParams(new URLSearchParams(search))
    expect(old('view=abilities&kind=smokes&player=12')).toMatchObject({ kinds: ['smokes'], players: ['12'], where: 'exact' })
    expect(old('kind=all').kinds).toHaveLength(6)
    expect(['0-20', '20-40', '40+'].map((time) => old(`view=operator&time=${time}`).time)).toEqual([
      { from: 0, to: 20 }, { from: 20, to: 40 }, { from: 40, to: Infinity },
    ])
    expect(old('matches=5').matches).toBe('5')
    // A numbered spot is a circle on the heatmap.
    expect(old('kind=traps&spot=1').where).toBe('stood')
  })
})

describe('comparing with other teams', () => {
  // Team 1 is ours. Team 2 has three defense rounds, and one on attack.
  const file: LeagueFile = {
    version: 1,
    teams: ['1', '2'],
    rounds: [[0, 1, 0, 1], [1, 1, 0, 1], [1, 1, 0, 0], [1, 1, -1, 1], [1, 0, 1, 1]],
    abilities: ['trapwire', 'paranoia'],
    uses: [0, 0, 0, 0, 0, 1, 0, 0, 50, 0, 1, 0, 0, 60, 0, 2, 0, 1, 900, 0, 3, 1, 1, 0, 0, 4, 0, 0, 0, 0],
    operator: [1, 4, 0, 0, 1, 30, 900, 0, 2, 4, 900, 0, 0, 4, 0, 0],
    odin: [],
    ground: { step: 500, cells: [[0, 0, 0], [18, 0, 1]] },
  }
  const league = openLeague(file, '1')
  const query = { side: 'defense' as const, ability: null, kinds: ['traps' as const], when: 'all' as const }
  it('counts rounds of other teams on the same side, out of rounds with that ability', () => {
    expect(league.abilityAt(query, spot)).toEqual({ part: 1, whole: 2 })
    expect(league.abilityAt({ ...query, when: 'before' }, spot)).toEqual({ part: 1, whole: 1 })
    expect(league.abilityAt({ ...query, side: 'both' }, spot)).toEqual({ part: 2, whole: 3 })
    expect(league.abilityAt({ ...query, kinds: [], ability: 'paranoia' }, spot)).toEqual({ part: 1, whole: 1 })
  })
  it('compares weapons and sites', () => {
    expect(league.weaponAt('operator', 'defense', null, spot)).toEqual({ part: 1, whole: 2 })
    expect(league.weaponAt('operator', 'defense', { from: 20, to: 40 }, spot)).toEqual({ part: 0, whole: 1 })
    expect(league.weaponForward('operator')).toEqual({ part: 2, whole: 2 })
    expect(league.sites('defense', 'A')).toEqual({ attacked: { part: 2, whole: 2 }, won: { part: 1, whole: 2 } })
  })
  it('knows whose ground a place is, and when it is unknown', () => {
    expect([[10, 10], [9100, 10], [-900, 0]].map((xy) => league.isForward(xy as XY))).toEqual([false, true, null])
    const entries = [hold(r1, 'p1', { positions: [[0, 0, 0], [9, 9100, 0]] }), hold(r2, 'p1', { positions: [[0, 0, 0]] })]
    expect(forwardRounds(entries, league.isForward)).toEqual({ part: 1, whole: 2 })
  })
  it('only calls clear differences unusual', () => {
    const bar = { gap: 0.15, certainty: 4 }
    expect(standsOut({ part: 40, whole: 50 }, { part: 300, whole: 1000 }, bar)).toBe(true)
    expect(standsOut({ part: 3, whole: 5 }, { part: 300, whole: 1000 }, bar)).toBe(false)
    expect(standsOut({ part: 0, whole: 0 }, { part: 300, whole: 1000 }, bar)).toBe(false)
  })
})

describe('backtest', () => {
  const near: XY = [100, 100]
  const far: XY = [9000, 9000]
  const rounds = ['1', '2'].flatMap((s) => Array.from({ length: 6 }, (_, i) => round(s, 'beta', i, 'defense')))
  // Earlier they always used the first place. In the latest match only twice.
  const abilities = rounds.map((r) => use(r, 'p1', 'cypher', 'trapwire', { cast_xy: r.series === '1' || r.number < 2 ? near : far }))
  const habits = { ...madeUpHabits(), rounds, abilities }
  it('finds spots without the latest match, then checks them in it', () => {
    const found = backtest(habits, rounds)!
    expect(found.match.id).toBe('2')
    expect(found.results).toMatchObject([{ side: 'defense', kind: 'traps', before: { part: 6, whole: 6 }, latest: { part: 2, whole: 6 } }])
  })
  it('needs an earlier match and enough rounds', () => {
    expect(backtest(habits, rounds.slice(0, 6))).toBeNull()
    expect(backtest(habits, rounds.slice(0, 9))).toBeNull()
  })
})
