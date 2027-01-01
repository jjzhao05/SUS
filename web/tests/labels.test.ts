import { describe, expect, it } from 'vitest'
import type { XY } from '../src/data/types.ts'
import { overlap, placeLetters, placeNames, rasterFloor, type Label } from '../src/lib/labels.ts'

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
  it('keeps letters clear of badges, and names clear of letters', () => {
    const around = { taken: [], badges: [{ x: 120, y: 120, radius: 15 }], area, floor: floor.share }
    const [letter] = placeLetters([{ name: 'A', x: 120, y: 120 }], 30, 90, around)
    expect(Math.hypot(...middle(letter!).map((v) => v - 120))).toBeGreaterThan(20)
    expect(floor.share(letter!)).toBe(1)
  })
  it('keeps a letter on the floor, smaller if it has to be', () => {
    // A hallway 26 high between two walls, with badges on both sides of the letter.
    const hall = rasterFloor([[[50, 100], [350, 100], [350, 126], [50, 126]]], area.width, area.height)
    const [letter] = placeLetters([{ name: 'C', x: 200, y: 113 }], 38, 60, { taken: [], badges: [{ x: 200, y: 113, radius: 15 }], area, floor: hall.share })
    expect(hall.share(letter!)).toBeGreaterThan(0.95)
    expect(letter!.height).toBeLessThan(30)
    // Badges everywhere: it stays on the floor, behind them.
    const full = placeLetters([{ name: 'C', x: 200, y: 113 }], 38, 60, { taken: [], badges: [{ x: 200, y: 113, radius: 200 }], area, floor: hall.share })
    expect(hall.share(full[0]!)).toBeGreaterThan(0.95)
  })
  const style = { measure: (t: string) => t.length * 6, lineHeight: 11, padX: 3, padY: 1 }
  const ground = { levels: [1, 2, 4], fixed: [], badgesAt: () => [], taken: [], area: { x: 0, y: 0, width: 400, height: 400 }, floor: () => 1 }
  it('gives every name one place, and lets it in once there is room', () => {
    const names = placeNames([{ name: 'Long name', x: 200, y: 200 }, { name: 'Other name', x: 202, y: 200 }, { name: 'Third name', x: 204, y: 200 }, { name: 'Fourth name', x: 206, y: 204 }], style, ground)
    expect(names).toHaveLength(4)
    const from = names.map((n) => n.from)
    expect(from[0]).toBe(1)
    for (const zoom of [1, 1.6, 2, 3, 4, 9]) {
      const shown = names.filter((n) => zoom >= n.from).map((n) => ({ ...n, x: n.x * zoom - n.width / 2, y: n.y * zoom - n.height / 2 }))
      shown.forEach((a, i) => shown.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(0)))
    }
  })
  it('keeps names clear of letters, buttons, and badges that come later', () => {
    const at = [{ name: 'Yard', x: 200, y: 200 }]
    expect(placeNames(at, style, { ...ground, fixed: [{ x: 200, y: 200, width: 30, height: 30 }] })[0]!.y).not.toBe(200)
    expect(placeNames(at, style, { ...ground, taken: [{ x: 0, y: 0, width: 400, height: 400 }] })[0]!.from).toBe(2)
    const [name] = placeNames(at, style, { ...ground, badgesAt: (zoom) => (zoom === 4 ? [{ x: 800, y: 800, radius: 15 }] : []) })
    expect(Math.hypot(name!.x * 4 - 800, name!.y * 4 - 800)).toBeGreaterThan(15)
  })
  it('puts a name on the floor, or lets it wait until you zoom in', () => {
    // A hallway that ends at 210, narrower than the name.
    const near = (rect: { x: number; y: number; width: number; height: number }, zoom: number) => Number(rect.x + rect.width / 2 < 210 * zoom)
    const [name] = placeNames([{ name: 'Yard', x: 200, y: 200 }], style, { ...ground, floor: near, fixed: [{ x: 190, y: 200, width: 90, height: 90 }] })
    expect(name!.from).toBeGreaterThan(1)
    expect(name!.x).toBeLessThan(210)
  })
})
