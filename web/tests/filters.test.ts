import { describe, expect, it } from 'vitest'
import { inRounds, mapsPlayed, matchesOnMap, narrowAbilities, playerLabels, selectSample } from '../src/lib/filters.ts'
import { madeUpHabits, round, use } from './fixtures.ts'

const habits = madeUpHabits()
const names = playerLabels(habits)
const none = { player: null, agent: null, ability: null }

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

describe('player, agent and ability filters', () => {
  const r = round('1', 'beta', 1, 'attack')
  const uses = [
    use(r, 'p1', 'omen', 'dark-cover'),
    use(r, 'p1', 'omen', 'paranoia'),
    use(r, 'p1', 'viper', 'toxic-screen'),
    use(r, 'p2', 'sova', 'recon-bolt'),
  ]
  it('applies all three', () => {
    const result = narrowAbilities(uses, { player: 'p1', agent: 'omen', ability: 'paranoia' }, names)
    expect(result.entries).toEqual([uses[1]])
  })
  it('offers only what the earlier choices leave', () => {
    const result = narrowAbilities(uses, { ...none, player: 'p1', agent: 'omen' }, names)
    expect(result.players.map((o) => o.name)).toEqual(['one', 'two'])
    expect(result.agents.map((o) => o.value)).toEqual(['omen', 'viper'])
    expect(result.abilities.map((o) => o.name)).toEqual(['Dark Cover', 'Paranoia'])
  })
  it('resets choices that no longer exist to All', () => {
    const result = narrowAbilities(uses, { player: 'p2', agent: 'omen', ability: 'dark-cover' }, names)
    expect(result).toMatchObject({ player: 'p2', agent: null, ability: null })
    expect(result.entries).toEqual([uses[3]])
    expect(narrowAbilities(uses, { ...none, player: 'gone' }, names).entries).toHaveLength(4)
  })
  it('joins entries to rounds by id', () => {
    const other = round('2', 'beta', 1, 'attack')
    expect(inRounds([...uses, use(other, 'p1', 'omen', 'paranoia')], [other])).toHaveLength(1)
  })
  it('tells apart players who share a name', () => {
    const label = playerLabels({ ...habits, players: { p1: 'same', p2: 'same', p3: 'solo' } })
    expect([label('p1'), label('p3'), label('p9')]).toEqual(['same (p1)', 'solo', 'Player p9'])
  })
})
