import type { AbilityUse, Habits, OperatorEntry, Round, Side } from '../src/data/types.ts'

/** Everything here is made up. Never paste real match data into tests. */
export const round = (series: string, map: string, number: number, side: Side): Round => ({
  round: `${series}_${map}_${number}`,
  map,
  side,
  series,
  number,
  won: true,
  attack_site: null,
  planted: false,
  seconds: 60,
})

export const use = (r: Round, player: string, agent: string, ability: string, extra: Partial<AbilityUse> = {}): AbilityUse => ({
  round: r.round,
  map: r.map,
  side: r.side,
  player,
  agent,
  ability,
  t: 10,
  phase: 'during',
  cast_xy: [100, 100],
  aim: null,
  ...extra,
})

export const hold = (r: Round, player: string, extra: Partial<OperatorEntry> = {}): OperatorEntry => ({
  round: r.round,
  map: r.map,
  side: r.side,
  player,
  agent: 'agent-x',
  had_at_start: true,
  positions: [],
  shots: [],
  ...extra,
})

/** Seven matches. Odd ones include "alpha", all include "beta". Two rounds a map, one on each side. */
export function madeUpHabits(): Habits {
  const ids = ['1', '2', '3', '4', '5', '6', '7']
  const rounds = ids.flatMap((s) =>
    (Number(s) % 2 ? ['alpha', 'beta'] : ['beta']).flatMap((m) => [round(s, m, 1, 'attack'), round(s, m, 2, 'defense')]),
  )
  return {
    team: '1',
    name: 'Testers',
    series: ids.map((s) => ({ id: s, event: 'Test Cup', date: `2020-01-0${s}`, opponent: '2', opponent_name: 'Others' })),
    players: { p1: 'one', p2: 'two' },
    rounds,
    abilities: [],
    operators: [],
    odin: [],
    complete: false,
  }
}
