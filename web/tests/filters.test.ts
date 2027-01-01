import { describe, expect, it } from 'vitest'
import { inRounds, mapShown, mapsPlayed, matchesOnMap, options, playerLabels, selectSample, toMap } from '../src/lib/filters.ts'
import { DEFAULTS } from '../src/lib/params.ts'
import { readable } from '../src/lib/names.ts'
import { madeUpHabits, round, use } from './fixtures.ts'

const habits = madeUpHabits()


describe('last N matches', () => {
  it('counts only matches that included the map', () => {
    expect(matchesOnMap(habits, 'beta', '5').map((s) => s.id)).toEqual(['3', '4', '5', '6', '7'])
    expect(matchesOnMap(habits, 'alpha', '5').map((s) => s.id)).toEqual(['1', '3', '5', '7'])
  })
  it('returns every match for "all" and when there are fewer than asked for', () => {
    expect(matchesOnMap(habits, 'beta', 'all')).toHaveLength(7)
    expect(matchesOnMap(habits, 'beta', '10')).toHaveLength(7)
  })
  it('is empty for a map the team has not played', () => {
    expect(selectSample(habits, 'gamma', '5', 'both')).toEqual({ rounds: [], matches: 0, available: 0, dates: null })
  })
})

describe('sample', () => {
  it('counts only rounds on the chosen side, and reports real dates', () => {
    const both = selectSample(habits, 'beta', '5', 'both')
    expect([both.matches, both.rounds.length, both.available]).toEqual([5, 10, 7])
    expect(both.dates).toEqual({ from: '2020-01-03', to: '2020-01-07' })
    const attack = selectSample(habits, 'beta', '5', 'attack')
    expect(attack.rounds).toHaveLength(5)
    expect(attack.rounds.every((r) => r.side === 'attack')).toBe(true)
  })
  it('lists maps with match and round counts', () => {
    expect(mapsPlayed(habits)).toEqual([
      { map: 'beta', matches: 7, rounds: 14 },
      { map: 'alpha', matches: 4, rounds: 8 },
    ])
  })
})

describe('entries and names', () => {
  const r = round('1', 'beta', 1, 'attack')
  it('joins entries to rounds by id', () => {
    const other = round('2', 'beta', 1, 'attack')
    expect(inRounds([use(r, 'p1', 'omen', 'dark-cover'), use(other, 'p1', 'omen', 'paranoia')], [other])).toHaveLength(1)
  })
  it('lists choices with the most used first', () => {
    const uses = ['paranoia', 'dark-cover', 'dark-cover'].map((ability) => use(r, 'p1', 'omen', ability))
    expect(options(uses, (u) => u.ability, readable).map((o) => [o.name, o.count])).toEqual([['Dark Cover', 2], ['Paranoia', 1]])
  })
  it('tells apart players who share a name', () => {
    const label = playerLabels({ ...habits, players: { p1: 'same', p2: 'same', p3: 'solo' } })
    expect([label('p1'), label('p3'), label('p9')]).toEqual(['same (p1)', 'solo', 'Player p9'])
  })
})

describe('another map', () => {
  const habits = madeUpHabits()
  habits.rounds = habits.rounds.map((r) => ({ ...r, patch: r.map === 'alpha' || r.series === '1' ? '1.0' : '2.0', agents: r.series === '1' ? ['a', 'b'] : ['c', 'd'] }))

  it('keeps what fits and lets go of the spot, the time and the round', () => {
    const before = { ...DEFAULTS, team: '1', map: 'beta', side: 'attack' as const, matches: '5' as const, players: ['p1'], patch: '1.0', comp: 'a_b', spot: 2, time: { from: 0, to: 10 }, round: 'x' }
    expect(toMap(habits, before, 'alpha')).toEqual({ ...before, map: 'alpha', spot: null, time: null, round: null })
  })

  it('drops a patch or line-up that was never played there, alone or together', () => {
    expect(toMap(habits, { ...DEFAULTS, patch: '2.0', comp: 'c_d' }, 'alpha')).toMatchObject({ patch: null, comp: 'c_d' })
    expect(toMap(habits, { ...DEFAULTS, patch: '2.0', comp: 'a_b' }, 'beta')).toMatchObject({ patch: '2.0', comp: null })
  })

  it('keeps the type of an ability that may not be used there', () => {
    expect(toMap(habits, { ...DEFAULTS, ability: 'dark-cover' }, 'alpha').kinds).toEqual(['smokes'])
  })

  it('shows the map they play most when the link has another', () => {
    expect([mapShown(mapsPlayed(habits), 'alpha'), mapShown(mapsPlayed(habits), 'nope'), mapShown([], 'alpha')]).toEqual(['alpha', 'beta', null])
  })
})
