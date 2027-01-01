import { describe, expect, it } from 'vitest'
import type { Odds, Replay, Snapshot, XY } from '../src/data/types.ts'
import { SIGN_LABEL, clock, earlyCall, endOf, evidence, findJumps, frameAt, killsOf, knownAt, reasonsBetween, reasonsNow, verdict, withEveryReason } from '../src/lib/replay.ts'
import { pathsOf } from '../src/lib/motion.ts'
import { round, use } from './fixtures.ts'

const SIGNS = Object.keys(SIGN_LABEL)
const [SMOKES, , , FIGHT] = SIGNS as [string, string, string, string]

const moment = (t: number, a: number, extra: Partial<Snapshot> = {}): Snapshot => ({
  t,
  xy: [[t * 100, 0], [500, 500]],
  health: [100, 100],
  spike_carrier: 0,
  spike_xy: [t * 100, 0],
  last_seen: [null],
  odds: { A: a, B: 0.9 - a, nowhere: 0.1 },
  usual_odds: { A: 0.45, B: 0.45, nowhere: 0.1 },
  reasons: [],
  next_site: 'B',
  ...extra,
})
const change = (b: number): Odds => ({ A: -b, B: b, nowhere: 0 })
const every = (known: Record<string, number>) => SIGNS.map((sign) => ({ sign, change: change(known[sign] ?? 0) }))
const replay = (snapshots: Snapshot[], extra: Partial<Replay> = {}): Replay => ({
  round: '1_alpha_1',
  event: 'Test Cup',
  date: '2020-01-01',
  map: 'alpha',
  number: 1,
  split: 'test',
  attack: { team: '1', name: 'Testers' },
  defense: { team: '2', name: 'Others' },
  score: [0, 0],
  attack_won: true,
  attack_site: 'B',
  plant_time: null,
  players: [
    { id: 'p1', name: 'one', agent: 'omen', side: 'attack' },
    { id: 'p2', name: 'two', agent: 'jett', side: 'defense' },
  ],
  snapshots,
  ...extra,
})

describe('playback', () => {
  const at = (snapshots: Snapshot[], t: number) => frameAt({ snapshots }, pathsOf(replay(snapshots), null), t)

  it('slides odds and players between updates', () => {
    const { odds, players } = at([moment(0, 0.4), moment(2, 0.6)], 1)
    expect(odds.A).toBeCloseTo(0.5)
    expect(players[0]!.xy).toEqual([100, 0])
  })
  it('hides a spike with no known place', () => {
    expect(at([moment(0, 0.4, { spike_carrier: null, spike_xy: [0, 0] })], 0).spike).toBeNull()
  })
  it('stays inside the round', () => {
    const list = [moment(0, 0.4), moment(2, 0.6)]
    expect(at(list, -5).odds.A).toBe(0.4)
    expect(at(list, 99).odds.A).toBe(0.6)
  })
  it('goes on after the odds, until the round is won', () => {
    const list = [moment(0, 0.4), moment(2, 0.6)]
    const tracks = {
      version: 2 as const,
      players: { p1: { points: [[0, 0, 0], [9, 900, 0]] as [number, number, number][], down: [] }, p2: { points: [[0, 500, 500]] as [number, number, number][], down: [] } },
      kills: [[8, 'p2', 'p1', 'vandal'], [8, 'gone', 'p1', null]] as [number, string, string, string | null][],
      plant: [5, 70, 80] as [number, number, number],
    }
    const made = replay(list, { tracks })
    const paths = pathsOf(made, null)
    expect([endOf(made), endOf({ snapshots: list })]).toEqual([9, 2])
    expect(frameAt(made, paths, 4)).toMatchObject({ carrier: 0 })
    expect(frameAt(made, paths, 6)).toMatchObject({ carrier: null, spike: [70, 80] })
    expect(killsOf(made)).toEqual([{ t: 8, killer: 1, victim: 0, weapon: 'vandal' }])
  })
  it('writes times as minutes and seconds', () => expect([0, 9.9, 64].map(clock)).toEqual(['0:00', '0:09', '1:04']))
})

describe('big moments', () => {
  it('finds a jump and names the site that rose', () => {
    expect(findJumps([moment(0, 0.5), moment(2, 0.5), moment(4, 0.15), moment(6, 0.15)])).toEqual([{ from: 1, to: 2, site: 'B' }])
  })
  it('joins a jump spread over two updates', () => {
    expect(findJumps([moment(0, 0.6), moment(2, 0.45), moment(4, 0.3)])).toEqual([{ from: 0, to: 2, site: 'B' }])
  })
  it('ignores small changes', () => expect(findJumps([moment(0, 0.5), moment(2, 0.4), moment(4, 0.5)])).toEqual([]))
})

describe('reasons', () => {
  it('compares two moments, largest first', () => {
    const from = moment(0, 0.5, { reasons: every({ [SMOKES]: 0.05 }) })
    const to = moment(2, 0.15, { reasons: every({ [SMOKES]: 0.25, [FIGHT]: 0.1 }) })
    const { helped, against, exact, before, after } = reasonsBetween(from, to, 'B')
    expect(helped.map((r) => [r.sign, Math.round(r.change * 100)])).toEqual([[SMOKES, 20], [FIGHT, 10]])
    expect([against, exact]).toEqual([null, true])
    expect([before, after].map((v) => Math.round(v * 100))).toEqual([40, 75])
  })
  it('counts a change in the usual odds', () => {
    const to = moment(2, 0.15, { reasons: every({}), usual_odds: { A: 0.2, B: 0.7, nowhere: 0.1 } })
    expect(reasonsBetween(moment(0, 0.4, { reasons: every({}) }), to, 'B').helped[0]!.sign).toBe('usual odds')
  })
  it('leaves out changes that a missing reason could explain', () => {
    const from = moment(0, 0.5, { reasons: [{ sign: SMOKES, change: change(0.1) }] })
    const to = moment(2, 0.15, { reasons: [{ sign: SMOKES, change: change(0.3) }, { sign: FIGHT, change: change(0.09) }] })
    const { helped, exact } = reasonsBetween(from, to, 'B')
    expect(helped.map((r) => r.sign)).toEqual([SMOKES])
    expect(exact).toBe(false)
  })
  it('explains the favorite when paused', () => {
    const { site, helped, against } = reasonsNow(moment(0, 0.2, { reasons: every({ [SMOKES]: 0.3, [FIGHT]: -0.05 }) }))
    expect([site, helped[0]!.sign, against!.sign]).toEqual(['B', SMOKES, FIGHT])
  })
  it('reads files with every reason saved', () => {
    const changes = { A: SIGNS.map(() => 0), B: SIGNS.map((_, i) => i / 100), nowhere: SIGNS.map(() => 0) }
    const { snapshots } = withEveryReason(replay([moment(0, 0.4, { changes })], { signs: SIGNS }))
    expect(snapshots[0]!.reasons).toHaveLength(SIGNS.length)
    expect(snapshots[0]!.reasons[3]).toEqual({ sign: FIGHT, change: { A: 0, B: 0.03, nowhere: 0 } })
  })
  it('only mentions smokes used so far', () => {
    const r = round('1', 'alpha', 1, 'attack')
    const casts = [use(r, 'p1', 'omen', 'dark-cover', { t: 1, landing_estimate_xy: [0, 0] }), use(r, 'p1', 'omen', 'dark-cover', { t: 9, landing_estimate_xy: [0, 0] })]
    const info = { sites: {}, bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } }
    const made = replay([moment(0, 0.4), moment(4, 0.4)])
    expect(evidence(SMOKES, made, 0, casts, info)).toBe('None used yet')
    expect(evidence(SMOKES, made, 1, casts, info)).toContain('Dark Cover')
    expect(evidence(SMOKES, made, 1, casts, info)).toContain('3s ago')
  })
})

describe('the result', () => {
  it('counts right picks and when they became right for good', () => {
    expect(verdict([moment(0, 0.2), moment(2, 0.7), moment(4, 0.2)])).toEqual({ right: 2, total: 3, since: 4 })
    expect(verdict([moment(0, 0.2), moment(2, 0.7)]).since).toBeNull()
  })
})

describe('early calls', () => {
  const info = { sites: { A: [0, 0] as XY, B: [9000, 0] as XY }, bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } }
  const made = replay([])
  const call = (a: number, x: number, health = 100) =>
    earlyCall(moment(0, a, { xy: [[x, 0], [0, 0]], health: [health, 100] }), made, info)

  it('needs high odds and attackers away from the site', () => {
    expect(call(0.8, 5000)).toBe('A')
    expect(call(0.78, 5000)).toBeNull()
    expect(call(0.8, 1000)).toBeNull()
    expect(call(0.8, 5000, 0)).toBeNull()
  })
})

describe('what defenders knew', () => {
  const r = round('1', 'alpha', 1, 'attack')
  const casts = [
    use(r, 'p1', 'omen', 'dark-cover', { t: 1, landing_estimate_xy: [500, 500] }),
    use(r, 'p1', 'omen', 'paranoia', { t: 3, landing_estimate_xy: null }),
  ]
  const made = replay([moment(0, 0.4), moment(4, 0.4, { last_seen: [[7, 8, 1.5]] }), moment(40, 0.4, { health: [0, 100], last_seen: [[7, 8, 3]] })])

  it('hides attackers until they trade damage', () => {
    expect(knownAt(made, 2, casts).seen).toEqual([])
    expect(knownAt(made, 5, casts).seen).toEqual([{ player: 0, xy: [7, 8], ago: 2.5 }])
    expect(knownAt(made, 40, casts).seen).toEqual([])
  })
  it('places smokes only, for as long as they last', () => {
    const { smokes, used } = knownAt(made, 4, casts)
    expect(smokes).toEqual([{ ability: 'dark-cover', xy: [500, 500] }])
    expect(used.map((u) => u.ability)).toEqual(['paranoia', 'dark-cover'])
    expect(knownAt(made, 2, casts).used).toHaveLength(1)
    expect(knownAt(made, 40, casts).smokes).toEqual([])
  })
})
