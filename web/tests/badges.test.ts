import { describe, expect, it } from 'vitest'
import { badgeShown, pickBadges } from '../src/lib/badges.ts'

describe('the badges on the home page', () => {
  const area = { x: 0, y: 50, width: 400, height: 350 }
  const spot = (x: number, y: number, agent = `${x} ${y}`) => ({ x, y, radius: 20, agent })
  it('skips spots off screen, behind the card or on another one, and goes from top to bottom', () => {
    const spots = [spot(300, 300), spot(310, 310), spot(300, 60), spot(50, 200), spot(300, 100), spot(200, 200), spot(200, 330)]
    expect(pickBadges(spots, 8, area, [{ x: 0, y: 150, width: 100, height: 100 }])).toEqual([4, 5, 0, 6])
    expect(pickBadges(spots, 2, area, [])).toEqual([3, 0])
  })
  it('takes the busiest first, and at most two of one agent', () => {
    const spots = [spot(50, 100, 'killjoy'), spot(50, 200, 'killjoy'), spot(50, 300, 'killjoy'), spot(200, 100, 'omen')]
    expect(pickBadges(spots, 8, area, [])).toEqual([0, 3, 1])
  })
  it('brings them in one at a time, all before three quarters of the pause', () => {
    const at = (pause: number) => [0, 1, 2, 3].map((i) => badgeShown(i, 4, pause, 0))
    expect(at(0)).toEqual([0, 0, 0, 0])
    expect(at(0.75)).toEqual([1, 1, 1, 1])
    for (let p = 0; p <= 1; p += 0.01) expect(at(p).filter((v) => v > 0 && v < 1).length).toBeLessThanOrEqual(1)
  })
  it('takes them away from the bottom to the top', () => {
    expect([0, 1, 2, 3].map((i) => badgeShown(i, 4, 1, 0.5))).toEqual([1, 1, 0, 0])
    expect([0, 1, 2, 3].map((i) => badgeShown(i, 4, 1, 1))).toEqual([0, 0, 0, 0])
  })
})
