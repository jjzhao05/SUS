import { describe, expect, it } from 'vitest'
import type { XY } from '../src/data/types.ts'
import { overlap, placeLabels, rasterFloor, tagPositions, type Label } from '../src/lib/labels.ts'

const style = { measure: (text: string) => text.length * 7, lineHeight: 13, padX: 4, padY: 2 }
const area = { width: 600, height: 400 }
/** An invented room with a solid block in the middle. */
const room: XY[][] = [
  [[50, 50], [550, 50], [550, 350], [50, 350]],
  [[200, 150], [400, 150], [400, 250], [200, 250]],
]
const floor = rasterFloor(room, area.width, area.height)
const middle = (l: Label): [number, number] => [l.x + l.width / 2, l.y + l.height / 2]

describe('names on the map', () => {
  it('knows floor from walls and holes', () => {
    expect([floor.has(100, 100), floor.has(300, 200), floor.has(20, 20), floor.has(-5, 900)]).toEqual([true, false, false, false])
    expect(floor.share({ x: 60, y: 60, width: 60, height: 60 })).toBeCloseTo(1)
    expect(floor.share({ x: 210, y: 160, width: 60, height: 60 })).toBe(0)
  })
  it('leaves a name with room where it is', () => {
    const [label] = placeLabels([{ name: 'Yard', x: 120, y: 200, style }], floor, area)
    expect(Math.hypot(middle(label!)[0] - 120, middle(label!)[1] - 200)).toBeLessThan(8)
  })
  it('moves names from outside or from a hole onto the floor', () => {
    const labels = placeLabels([{ name: 'North', x: 300, y: 30, style }, { name: 'Center', x: 300, y: 170, style }], floor, area)
    for (const label of labels) {
      expect(floor.has(...middle(label!))).toBe(true)
      expect(floor.share(label!)).toBeGreaterThan(0.95)
    }
  })
  it('separates names in the same place', () => {
    const labels = placeLabels(['One', 'Two Rooms', 'Three', 'Four'].map((name) => ({ name, x: 105, y: 105, style })), floor, area)
    expect(labels.every(Boolean)).toBe(true)
    labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => expect(overlap(a!, b!)).toBe(0)))
  })
  it('does not push a name through a wall into the next room', () => {
    const rooms = rasterFloor([[[50, 50], [200, 50], [200, 350], [50, 350]], [[206, 50], [400, 50], [400, 350], [206, 350]]], 600, 400)
    const labels = placeLabels(['One', 'Two', 'Three'].map((name) => ({ name, x: 190, y: 100, style })), rooms, area)
    for (const label of labels) expect(middle(label!)[0]).toBeLessThan(200)
  })
  it('leaves a name out when there is no floor near it', () => {
    expect(placeLabels([{ name: 'Nowhere', x: 100, y: 100, style }], rasterFloor([], 600, 400), area)).toEqual([null])
  })
  it('puts numbers on their circle, clear of names', () => {
    const name = { x: 80, y: 130, width: 40, height: 30 }
    const [tag] = tagPositions([{ x: 100, y: 100, reach: 50 }], [name], 24)
    expect(Math.hypot(tag!.x - 100, tag!.y - 100)).toBeCloseTo(50)
    expect(overlap({ x: tag!.x - 12, y: tag!.y - 12, width: 24, height: 24 }, name)).toBe(0)
  })
})
