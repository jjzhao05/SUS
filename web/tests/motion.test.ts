import { describe, expect, it } from 'vitest'
import type { Snapshot, Track, XY } from '../src/data/types.ts'
import { siteEntry } from '../src/lib/clip.ts'
import { pathOf, pathsOf, placeAt } from '../src/lib/motion.ts'
import { createRouter } from '../src/lib/route.ts'

const track = (points: Track['points'], down: Track['down'] = []) => pathOf({ points, down }, null)
const xs = (path: ReturnType<typeof track>, from: number, to: number) =>
  Array.from({ length: Math.round((to - from) * 20) + 1 }, (_, i) => placeAt(path, from + i / 20).xy[0])

describe('smooth movement', () => {
  it('goes through every real position', () => {
    const path = track([[0, 0, 0], [1.3, 400, 50], [1.9, 700, 300], [4, 900, 200]])
    for (const [t, x, y] of path.points) {
      const { xy } = placeAt(path, t)
      expect(xy[0]).toBeCloseTo(x)
      expect(xy[1]).toBeCloseTo(y)
    }
  })
  it('never overshoots or turns back between two positions', () => {
    const moves = xs(track([[0, 0, 0], [1, 10, 0], [2, 800, 0], [3, 810, 0]]), 0, 3)
    expect(moves.every((x, i) => i === 0 || x >= moves[i - 1]! - 1e-9)).toBe(true)
    expect(Math.max(...moves)).toBeCloseTo(810)
  })
  it('keeps its speed at a real position instead of stopping', () => {
    const path = track([[0, 0, 0], [2, 800, 0], [4, 1600, 0]])
    expect(placeAt(path, 2.1).xy[0] - placeAt(path, 1.9).xy[0]).toBeGreaterThan(75)
  })
  it('stands still when the player did', () => {
    expect(xs(track([[0, 0, 0], [1, 500, 0], [5, 500, 0], [6, 900, 0]]), 1, 5).every((x) => Math.abs(x - 500) < 1e-6)).toBe(true)
  })
  it('jumps on a teleport', () => {
    const path = track([[0, 0, 0], [1, 5000, 0]])
    expect([0.4, 0.6].map((t) => placeAt(path, t).xy[0])).toEqual([0, 5000])
    expect(placeAt(path, 0.5).opacity).toBe(0)
    expect(placeAt(path, 0.1).opacity).toBe(1)
  })
  it('skips late events with old positions', () => {
    expect(track([[0, 0, 0], [2, 200, 0], [1, 900, 0], [3, 300, 0]]).points.map((p) => p[0])).toEqual([0, 2, 3])
  })
  it('waits at the first and last position', () => {
    const path = track([[1, 5, 0], [2, 50, 0]])
    expect([0, 9].map((t) => placeAt(path, t).xy[0])).toEqual([5, 50])
  })
  it('keeps the dead where they fell until they are revived', () => {
    const path = track([[0, 0, 0], [2, 200, 0], [6, 300, 0]], [[2, 6]])
    expect(placeAt(path, 5)).toMatchObject({ xy: [200, 0], alive: false })
    expect(placeAt(path, 6)).toMatchObject({ xy: [300, 0], alive: true })
  })
})

describe('without tracks', () => {
  const update = (t: number, x: number, position_age: number, health = 100) =>
    ({ t, position_age, xy: [[x, 0]], health: [health] }) as Snapshot
  const paths = (snapshots: Snapshot[], tracks: Parameters<typeof pathsOf>[0]['tracks'] = null) =>
    pathsOf({ snapshots, tracks, players: [{ id: 'p1', name: 'one', agent: 'omen', side: 'attack' }] }, null)

  it('does not count a repeated position twice', () => {
    expect(paths([update(0, 0, 0), update(2, 100, 0.5), update(4, 100, 2.5), update(6, 900, 0)])[0]!.points).toEqual([[0, 0, 0], [1.5, 100, 0], [6, 900, 0]])
  })
  it('notes deaths', () => {
    expect(paths([update(0, 0, 0), update(2, 100, 0, 0), update(4, 100, 0, 0)])[0]!.down).toEqual([[2, null]])
  })
  it('uses the tracks when there are any', () => {
    const real: Track = { points: [[0, 7, 7]], down: [] }
    expect(paths([update(0, 0, 0)], { version: 2, kills: [], plant: null, players: { p1: real } })).toEqual([{ ...real, hops: [] }])
    expect(paths([update(0, 7, 0), update(2, 7, 0, 0)], { version: 2, kills: [], plant: null, players: { p1: real } })[0]!.down).toEqual([[2, null]])
    expect(paths([update(0, 1, 0)], { version: 2, kills: [], plant: null, players: {} })[0]!.points).toEqual([[0, 1, 0]])
  })
})

describe('walls', () => {
  // A room with a wall coming down from one side, open at the other.
  const room: XY[][] = [[[0, 0], [4000, 0], [4000, 3000], [0, 3000]], [[1800, 0], [2200, 0], [2200, 2000], [1800, 2000]]]
  const router = createRouter({ walls: room })

  it('goes straight when nothing is in the way', () => {
    expect(router.route([500, 500], [1500, 2500])).toEqual([[500, 500], [1500, 2500]])
  })
  it('goes around a wall', () => {
    const way = router.route([1000, 500], [3000, 500])!
    expect([way[0], way.at(-1)]).toEqual([[1000, 500], [3000, 500]])
    expect(Math.max(...way.map((p) => p[1]))).toBeGreaterThan(2000)
  })
  it('has no way out of a closed room', () => {
    const closed = createRouter({ walls: [...room, [[1800, 2000], [2200, 2000], [2200, 3000], [1800, 3000]]] })
    expect(closed.route([1000, 500], [3000, 500])).toBeNull()
  })
  it('walks around it in time, and calls it a teleport when nobody could', () => {
    const walk = pathOf({ points: [[0, 1000, 500], [10, 3000, 500]], down: [] }, router)
    expect(walk.hops).toEqual([])
    expect(placeAt(walk, 5).xy[1]).toBeGreaterThan(1900)
    expect(placeAt(walk, 10).xy).toEqual([3000, 500])
    expect(pathOf({ points: [[0, 1000, 500], [2, 3000, 500]], down: [] }, router).hops).toEqual([0])
  })
})

describe('the short part of a round', () => {
  const walk = track([[0, 9000, 0], [20, 9000, 0], [30, 3000, 0], [60, 500, 0]])
  const entry = (path: ReturnType<typeof track>) => siteEntry([{ side: 'attack', path }], [0, 0], 60, 5)
  it('has an attacker walking onto the site', () => {
    const start = entry(walk)
    expect(placeAt(walk, start).xy[0]).toBeGreaterThan(1500)
    expect(placeAt(walk, start + 5).xy[0]).toBeLessThanOrEqual(1500)
  })
  it('avoids a teleport, also when it ends on the site', () => {
    const start = entry(track([[0, 9000, 0], [10, 9000, 0], [11, 1000, 0], [30, 900, 0], [60, 100, 0]]))
    expect(start > 11 || start + 5 <= 10).toBe(true)
  })
})
