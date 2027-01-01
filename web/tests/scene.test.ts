import { describe, expect, it } from 'vitest'
import type { Replay, Snapshot } from '../src/data/types.ts'
import { apart, inRow, numbersAt } from '../src/lib/apart.ts'
import { pathsOf } from '../src/lib/motion.ts'
import { frameAt, killsOf } from '../src/lib/replay.ts'
import { bigMoments, momentText, oddsLine, sceneAt, smokesAt, stopAt, type ReplayView } from '../src/lib/scene.ts'
import { round, use } from './fixtures.ts'

const at = (t: number, a: number, extra: Partial<Snapshot> = {}): Snapshot => ({
  t,
  xy: [[1000 + t, 0], [2000, 0], [5000, 5000]],
  health: [100, 100, 100],
  spike_carrier: 0,
  spike_xy: [1000 + t, 0],
  last_seen: [null, null],
  odds: { A: a, B: 0.9 - a, nowhere: 0.1 },
  usual_odds: { A: 0.45, B: 0.45, nowhere: 0.1 },
  reasons: [],
  next_site: 'A',
  ...extra,
})
const made = (snapshots: Snapshot[], extra: Partial<Replay> = {}): Replay => ({
  round: 'r', event: 'e', date: '2020-01-01', map: 'alpha', number: 1, split: 'test',
  attack: { team: '1', name: 'Testers' }, defense: { team: '2', name: 'Others' },
  score: [0, 0], attack_won: true, attack_site: 'A', plant_time: null,
  players: [
    { id: 'p1', name: 'one', agent: 'omen', side: 'attack' },
    { id: 'p2', name: 'two', agent: 'sova', side: 'attack' },
    { id: 'p3', name: 'three', agent: 'jett', side: 'defense' },
  ],
  snapshots,
  ...extra,
})

describe('what the map shows', () => {
  const r = round('1', 'alpha', 1, 'attack')
  const casts = [
    use(r, 'p1', 'omen', 'paranoia', { t: 4 }),
    use(r, 'p3', 'jett', 'tailwind', { t: 4, side: 'defense' }),
    use(r, 'p1', 'omen', 'dark-cover', { t: 1, landing_estimate_xy: [300, 300] }),
    use(r, 'p1', 'omen', 'fast-lane', { t: 1, landing_estimate_xy: [400, 400] }),
  ]
  const replay = made([at(0, 0.4), at(4, 0.4, { last_seen: [null, [1900, 50, 1.5]] }), at(8, 0.4, { spike_carrier: null, spike_xy: [70, 70] })], {
    plant_time: 9,
    tracks: {
      version: 2,
      kills: [[4.5, 'p1', 'p3', 'vandal']],
      plant: [9, 80, 80],
      players: { p1: { points: [[0, 1000, 0], [9, 1009, 0]], down: [] }, p2: { points: [[0, 2000, 0]], down: [] }, p3: { points: [[0, 5000, 5000]], down: [[4.5, null]] } },
    },
  })
  const paths = pathsOf(replay, null)
  const scene = (t: number, view: ReplayView) => sceneAt({ replay, frame: frameAt(replay, paths, t), kills: killsOf(replay), casts, t, view })

  it('shows everyone, what they just used, kills and the spike', () => {
    expect(scene(4, 'everyone').heads).toMatchObject([
      { player: 0, ago: null, hasSpike: true, ability: 'paranoia' },
      { player: 1, ago: null, hasSpike: false, ability: null },
      { player: 2, ability: 'tailwind' },
    ])
    expect(scene(5, 'everyone')).toMatchObject({ heads: [{ player: 0, killed: true }, { player: 1 }], fallen: [{ player: 2, fresh: true }], spike: null })
    expect(scene(8, 'everyone')).toMatchObject({ spike: [70, 70], fallen: [{ fresh: false }] })
  })
  it('never gives away an attacker the defenders have not seen, or the spike', () => {
    for (let t = 0; t < 9; t += 0.25) {
      const { heads, spike } = scene(t, 'defenders')
      const attackers = heads.filter((h) => replay.players[h.player]!.side === 'attack')
      // Only the second one was ever seen, and not at their real place.
      expect(attackers.map((h) => [h.player, h.xy])).toEqual(t >= 4 && t < 8 ? [[1, [1900, 50]]] : [])
      expect(heads.some((h) => h.hasSpike)).toBe(false)
      expect(attackers.some((h) => h.killed || h.ability || h.ago === null)).toBe(false)
      expect(spike).toBeNull()
    }
    expect(JSON.stringify(scene(5, 'defenders'))).not.toContain('1005')
  })
  it('shows the spike to everyone once it is planted', () => {
    expect(scene(9, 'defenders').spike).toEqual([80, 80])
    expect(scene(9, 'everyone').heads.some((h) => h.hasSpike)).toBe(false)
  })
  it('shows round smokes for as long as they last, and no walls', () => {
    expect(smokesAt(casts, 1.5)).toEqual([])
    expect(smokesAt(casts, 3)).toMatchObject([{ ability: 'dark-cover', xy: [300, 300] }])
    expect(smokesAt(casts, 17)).toEqual([])
  })
})

describe('the timeline', () => {
  it('ends at the plant, or with the round', () => {
    const snapshots = [at(0, 0.4), at(2, 0.4)]
    expect(stopAt(made(snapshots, { plant_time: 2.6 }))).toBe(2.6)
    expect(stopAt(made(snapshots))).toBe(2)
  })
  it('leaves out a big moment that comes with the plant', () => {
    const snapshots = [at(0, 0.2), at(2, 0.5), at(4, 0.5), at(6, 0.8)]
    expect(bigMoments(made(snapshots)).map((m) => m.t)).toEqual([2, 6])
    expect(bigMoments(made(snapshots, { plant_time: 6.5 })).map((m) => m.t)).toEqual([2])
    expect(momentText(bigMoments(made(snapshots))[0]!)).toBe('0:02: A went from 20% to 50%')
  })
  it('holds the last odds until the end', () => {
    expect(oddsLine([at(0, 0.2), at(2, 0.5)], 'A', 3.5)).toEqual([[0, 0.2], [2, 0.5], [3.5, 0.5]])
  })
})

describe('keeping things apart', () => {
  const closest = (spots: { x: number; y: number }[]) => Math.min(...spots.flatMap((a, i) => spots.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))))
  it('separates heads, also in the same place, and leaves the spike alone', () => {
    const same = apart([...Array.from({ length: 10 }, () => ({ x: 200, y: 200 })), { x: 200, y: 200, fixed: true }], 31)
    expect(closest(same)).toBeGreaterThan(30)
    expect(same.at(-1)).toEqual({ x: 200, y: 200 })
  })
  it('does not move what has room', () => {
    const spots = [{ x: 10, y: 10 }, { x: 60, y: 10 }]
    expect(apart(spots, 31)).toEqual(spots)
  })
  it('stays inside the map', () => {
    for (const { x, y } of apart(Array.from({ length: 5 }, (_, i) => ({ x: i, y: 5 })), 30, { width: 300, height: 300 })) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(14.9)
    }
  })
  it('puts the number of a tip on its spot, or beside the letter of its site', () => {
    const letters = [{ name: 'A', x: 100, y: 100 }]
    const place = ([x, y]: [number, number]) => ({ x, y })
    const tips = [{ at: 'A' }, { at: 'A' }, {}, { at: [250, 200] as [number, number] }]
    const numbers = numbersAt(tips, letters, place, 30, { width: 300, height: 300 })
    expect([numbers[2], numbers[3]]).toEqual([null, { x: 250, y: 200 }])
    expect(closest([numbers[0]!, numbers[1]!, letters[0]!])).toBeGreaterThan(29)
    // The buttons at the right are in the way.
    expect(numbersAt([{ at: 'A' }], letters, place, 30, undefined, [{ x: 120, y: 80, width: 40, height: 60 }])[0]!.x).toBe(70)
  })
  it('puts labels next to each other without overlap', () => {
    const row = inRow([100, 105, 290], [40, 40, 40], 0, 300)
    expect(row[1]! - row[0]!).toBeGreaterThanOrEqual(44)
    expect(row[2]!).toBe(280)
  })
})
