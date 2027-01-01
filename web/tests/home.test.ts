import { describe, expect, it } from 'vitest'
import type { XY } from '../src/data/types.ts'
import { contour } from '../src/lib/contour.ts'
import { crossesWall } from '../src/lib/home.ts'

describe('lines of equal heat', () => {
  const [nx, ny] = [5, 5]
  const hill = Array.from({ length: nx * ny }, (_, i) => Math.max(0, 1 - Math.hypot((i % nx) - 2, Math.floor(i / nx) - 2) / 2))

  it('draws one closed line around a hill', () => {
    const rings = contour(hill, nx, ny, 0.5)
    expect(rings).toHaveLength(1)
    for (const [x, y] of rings[0]!) expect(Math.hypot(x - 2, y - 2)).toBeCloseTo(1, 0)
  })
  it('draws nothing above the top', () => expect(contour(hill, nx, ny, 1.1)).toEqual([]))
  it('draws two lines around two hills', () => {
    const two = Array.from({ length: 35 }, (_, i) => Number(i === 8 || i === 12))
    expect(contour(two, 7, 5, 0.5)).toHaveLength(2)
  })
})

describe('shots and walls', () => {
  const wall: XY[][] = [[[0, 0], [10, 0], [10, 10], [0, 10]]]
  it('knows a shot inside a room from one through its wall', () => {
    expect(crossesWall([[2, 2], [8, 8]], wall)).toBe(false)
    expect(crossesWall([[2, 2], [18, 8]], wall)).toBe(true)
  })
})
