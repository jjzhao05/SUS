import { FACING_LENGTH } from '../src/config.ts'
import { describe, expect, it } from 'vitest'
import type { XY } from '../src/data/types.ts'
import { CALLOUTS } from '../src/lib/callouts.ts'
import { countNear, heatColor, heatField, type Color } from '../src/lib/heat.ts'
import { createProjection } from '../src/lib/coords.ts'
import { facingLines, operatorHeatMarks, operatorHits, operatorRoundMarks, operatorRounds } from '../src/lib/marks.ts'
import { describeSpot, siteLetters, PLAYER_SPOT, topSpots } from '../src/lib/spots.ts'
import { percent } from '../src/lib/stats.ts'
import { takeaway } from '../src/lib/summary.ts'
import { drawThumbnail } from '../src/lib/thumbnails.ts'
import { STEPS } from '../src/steps.ts'
import { hold, round, use } from './fixtures.ts'

const r1 = round('1', 'beta', 1, 'attack')
const r2 = round('1', 'beta', 2, 'attack')
const screen = createProjection({ minX: -1000, minY: -1000, maxX: 1000, maxY: 2000 })

describe('Operator counting', () => {
  const still = hold(r1, 'p1', { positions: [[0, 10, 10], [2, 20, 20], [4, 30, 30], [6, 700, 10]] })

  it('counts a player once per round in the same place, however long they stay', () => {
    expect(countNear(operatorHeatMarks([still]), [10, 10], 500)).toBe(1)
    expect(heatField(operatorHeatMarks([still]), screen, 50, 200).max).toBeCloseTo(1)
  })
  it('counts other rounds and other players separately on the heatmap', () => {
    const entries = [still, hold(r2, 'p1', { positions: [[0, 10, 10]] }), hold(r1, 'p2', { positions: [[0, 10, 10]] })]
    expect(countNear(operatorHeatMarks(entries), [10, 10], 500)).toBe(3)
    expect(heatField(operatorHeatMarks(entries), screen, 50, 200).max).toBeCloseTo(3)
  })
  it('counts a round once in the spot list, so shares never pass 100%', () => {
    const entries = [still, hold(r1, 'p2', { positions: [[0, 10, 10]] })]
    expect(operatorRounds(entries)).toBe(1)
    expect(topSpots(operatorRoundMarks(entries), PLAYER_SPOT)[0]?.count).toBe(1)
  })
  it('leaves out hits recorded far outside the map', () => {
    const shot = { t: 5, xy: [0, 0] as XY, target: 'x', kill: true }
    const targets = { version: 1 as const, rounds: { [r1.round]: [['x', 5, -50000, 0]] as [string, number, number, number][] } }
    const { hits } = operatorHits([hold(r1, 'p1', { shots: [shot, { ...shot, xy: [-50000, 900] }] })], targets)
    expect(hits).toEqual([shot])
  })
  it('finds where the player who was hit stood', () => {
    const shot = { t: 5.2, xy: [0, 0] as XY, target: 'x', kill: true }
    const entry = hold(r1, 'p1', { shots: [shot, { ...shot, t: 9 }] })
    const targets = { version: 1 as const, rounds: { [r1.round]: [['y', 5.2, 1, 1], ['x', 5.234, 300, 400]] as [string, number, number, number][] } }
    expect(operatorHits([entry], targets).hits.map((h) => h.target_xy)).toEqual([[300, 400], undefined])
    expect(operatorHits([entry]).hits[0]!.target_xy).toBeUndefined()
  })
  it('leaves out rounds the player did not start with the Operator, but keeps their hits', () => {
    const picked = hold(r2, 'p1', { had_at_start: false, shots: [{ t: 5, xy: [0, 0], target: 'x', kill: true }] })
    const hit = hold(r1, 'p1', { shots: [{ t: 5, xy: [0, 0], target: 'x', kill: false }] })
    expect(operatorRounds([picked])).toBe(0)
    expect(operatorHeatMarks([picked])).toEqual([])
    expect(operatorHits([picked, hit])).toMatchObject({ kills: 1, pickedUp: 1, hits: [{ kill: true }, { kill: false }] })
  })
})

describe('facing lines', () => {
  it('have one length, whether the player looked up or straight ahead, and skip casts without a direction', () => {
    const uses = [
      use(r1, 'p1', 'omen', 'paranoia', { aim: [0, 0.5] }),
      use(r1, 'p1', 'omen', 'paranoia', { aim: [-1, 0] }),
      use(r1, 'p1', 'omen', 'paranoia'),
    ]
    expect(facingLines(uses)).toEqual([
      [[100, 100], [100, 100 + FACING_LENGTH]],
      [[100, 100], [100 - FACING_LENGTH, 100]],
    ])
  })
})

describe('top spots', () => {
  it('ranks by count and never overlaps', () => {
    const at = (xy: XY, n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ xy, unit: `${tag}${i}` }))
    const spots = topSpots([...at([0, 0], 5, 'a'), ...at([1200, 0], 4, 'b'), ...at([9000, 9000], 3, 'c')], PLAYER_SPOT)
    // The first two groups fit in one circle.
    expect(spots.map((s) => s.count)).toEqual([9, 3])
    const [a, b] = spots
    expect(Math.hypot(a!.xy[0] - b!.xy[0], a!.xy[1] - b!.xy[1])).toBeGreaterThanOrEqual(a!.radius * 2)
  })
  it('is empty without marks', () => expect(topSpots([], PLAYER_SPOT)).toEqual([]))

  it('puts a site letter in its plant zone, or at the listed site without one', () => {
    const info = { sites: { A: [0, 0] as XY, B: [9000, 0] as XY }, bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } }
    const zone: XY[] = [[100, 100], [500, 100], [500, 300], [100, 300]]
    expect(siteLetters(info, [zone], 'testmap')).toEqual([{ name: 'A', xy: [300, 200] }, { name: 'B', xy: [9000, 0] }])
  })

  it('names a spot after the closest location', () => {
    for (const { name, xy: [x, y] } of CALLOUTS.haven!) expect(describeSpot([x + 50, y - 50], 'haven')).toBe(name)
    expect(describeSpot([0, 0], 'testmap')).toBe('Unnamed area')
  })
})

describe('percentages', () => {
  it.each([
    [34, 83, '41%'],
    [0, 10, '0%'],
    [1, 1000, '<1%'],
    [999, 1000, '99%'],
    [10, 10, '100%'],
    [0, 0, '–'],
  ])('%i of %i is %s', (part, whole, text) => expect(percent(part, whole)).toBe(text))
})

describe('heatmap', () => {
  it('is hottest where the marks are, on the same spot of the screen', () => {
    const marks = [[500, 1500], [500, 1500], [-500, 0]].map(([x, y], i) => ({ xy: [x, y] as XY, unit: `${i}` }))
    const field = heatField(marks, screen, 50, 200)
    const i = field.values.indexOf(field.max)
    const { x, y } = screen.toScreen([500, 1500])
    expect([i % field.nx, Math.floor(i / field.nx)]).toEqual([x / 50, y / 50])
    expect(field.max).toBeCloseTo(2)
  })
  it('is empty without marks', () => expect(heatField([], screen, 50, 200).max).toBe(0))
  it('counts what lies within the distance', () => {
    const marks = [0, 400, 600].map((x, i) => ({ xy: [x, 0] as XY, unit: `${i}` }))
    expect(countNear(marks, [0, 0], 500)).toBe(2)
  })
  it('goes from invisible to the last color', () => {
    const ramp: Color[] = [[0, 0, 0], [100, 100, 100], [200, 200, 200]]
    expect(heatColor(0, ramp)).toEqual([0, 0, 0, 0])
    expect(heatColor(1, ramp)).toEqual([200, 200, 200, 0.95])
    const steps = [0.1, 0.3, 0.6, 0.9].map((share) => heatColor(share, ramp)[0])
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
  })
})

describe('thumbnails', () => {
  it('draws every step completely, with no see-through pixels', () => {
    STEPS.forEach((_, step) => {
      const pixels = drawThumbnail(step)
      expect(pixels.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true)
    })
  })
})

describe('takeaway', () => {
  const spot = (count: number, label: string) => ({ xy: [0, 0] as XY, radius: 1, count, label })
  const base = { favorite: "one's favorite spot to use Paranoia", side: 'on attack', unit: 'uses', countedOnce: true }
  it('names a favorite, a tie, or the top spots together', () => {
    expect(takeaway({ ...base, spots: [spot(5, 'A Long'), spot(2, 'B Back')], total: 10 })).toBe(
      "On attack, one's favorite spot to use Paranoia is A Long: 5 of 10 uses (50%).",
    )
    expect(takeaway({ ...base, spots: [spot(3, 'A Long'), spot(3, 'B Back')], total: 10 })).toBe(
      'On attack, their top spots are tied: A Long and B Back, each with 3 of 10 uses (30%).',
    )
    const low = [spot(12, 'A Long'), spot(11, 'B Back'), spot(10, 'B Back')]
    expect(takeaway({ ...base, spots: low, total: 100 })).toBe(
      "On attack, their top spots are A Long and B Back. Together that's 33 of 100 uses (33%).",
    )
    // Rounds can count for several spots, so they are never added up.
    expect(takeaway({ ...base, spots: low, total: 100, countedOnce: false })).toBe(
      'On attack, their busiest spot is A Long: 12 of 100 uses (12%).',
    )
    expect(takeaway({ ...base, spots: [], total: 0 })).toBeNull()
  })
})
