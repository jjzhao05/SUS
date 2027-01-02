import { describe, expect, it } from 'vitest'
import type { AbilityUse, XY } from '../src/data/types.ts'
import { shapesAt, usualWalls } from '../src/lib/abilityShapes.ts'
import { abilityUses, endKnown } from '../src/lib/exact.ts'

const use = (ability: string, more: Partial<AbilityUse> = {}): AbilityUse => ({
  round: 'r', map: 'bind', side: 'attack', player: '1', agent: 'viper', ability, t: 10, phase: 'during', cast_xy: [0, 0], aim: [0.5, 0], ...more,
})
const reach = (rings: XY[][]) => Math.max(...rings.flat().map(([x]) => x))

describe('ability shapes', () => {
  it('draws a Viper wall 60 m long from where she stood', () => {
    const [wall] = shapesAt([use('toxic-screen')], 90, null)
    expect(reach(wall!.areas)).toBe(6000)
    expect(Math.min(...wall!.areas.flat().map(([x]) => x))).toBe(0)
  })
  it('shows a wall placed before the round from the start', () => {
    expect(shapesAt([use('toxic-screen', { phase: 'before', t: -12 })], 0, null)).toHaveLength(1)
  })
  it('only shows an ability while it lasts', () => {
    expect(shapesAt([use('nightfall')], 9, null)).toHaveLength(0)
    expect(shapesAt([use('nightfall')], 11, null)).toHaveLength(1)
    expect(shapesAt([use('nightfall')], 20, null)).toHaveLength(0)
  })
  it('stops Fast Lane at the first wall', () => {
    const room: XY[][] = [[[-500, -500], [1000, -500], [1000, 500], [-500, 500]]]
    const [lane] = shapesAt([use('fast-lane')], 11, room)
    expect(lane!.areas).toHaveLength(2)
    expect(reach(lane!.areas)).toBeLessThanOrEqual(1050)
  })
  it('draws Fault Line 8 m wide, 8 m ahead, without a known end', () => {
    const [line] = shapesAt([use('fault-line')], 11, null)
    const points = line!.areas.flat()
    expect(Math.min(...points.map(([x]) => x))).toBe(800)
    expect(Math.max(...points.map(([, y]) => y)) - Math.min(...points.map(([, y]) => y))).toBe(800)
    expect(line!.onward).not.toBeNull()
    expect(shapesAt([use('nightfall')], 11, null)[0]!.onward).toBeNull()
  })
  it('leaves out uses without an aim, and abilities without one fixed shape', () => {
    expect(shapesAt([use('toxic-screen', { aim: null }), use('barrier-orb')], 12, null)).toHaveLength(0)
  })
})

describe('usual walls', () => {
  const wall = (round: string, cast_xy: XY, aim: XY) => use('toxic-screen', { round, cast_xy, aim })
  it('puts walls from about the same place together, most rounds first', () => {
    const walls = usualWalls(abilityUses([
      wall('1', [0, 0], [0, 1]), wall('2', [20, 0], [0, 1]),
      wall('3', [3000, 0], [1, 0]), wall('4', [3100, 0], [1, 0.05]), wall('5', [3000, 50], [1, 0]),
      wall('6', [9000, 0], [1, 0]), use('nightfall', { round: '7' }),
    ]))
    expect(walls.map((w) => w.rounds)).toEqual([3, 2])
    expect(walls[0]!.share).toBe(0.5)
  })
  it('keeps walls apart that start together but point another way', () => {
    expect(usualWalls(abilityUses([wall('1', [0, 0], [1, 0]), wall('2', [0, 0], [1, 0]), wall('3', [0, 0], [-1, 0]), wall('4', [0, 0], [-1, 0])]))).toHaveLength(2)
  })
})

describe('where it lands', () => {
  it('leaves out throws without a landing spot, and keeps what is used at the player', () => {
    const [bolt, known, trap, wall] = abilityUses([use('recon-bolt'), use('recon-bolt', { landing_estimate_xy: [1, 1] }), use('trapwire'), use('toxic-screen')])
    expect([bolt, known, trap, wall].map((u) => endKnown(u!))).toEqual([false, true, true, true])
  })
  it('leaves out what is placed far away, such as stars, and keeps dashes', () => {
    expect(abilityUses([use('stars'), use('orbital-strike'), use('tailwind')]).map(endKnown)).toEqual([false, false, true])
  })
})
