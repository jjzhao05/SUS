import { describe, expect, it } from 'vitest'
import type { MapInfo } from '../src/data/types.ts'
import { createProjection, drawnArea } from '../src/lib/coords.ts'
import { above, close, createGrid, dropSmall, edges, fillHoles, rectangleAround, straighten, type Grid } from '../src/lib/outline.ts'
import { traceMap } from '../src/lib/traceMap.ts'

const box = { minX: -1000, minY: -2000, maxX: 3000, maxY: 4000 }
const p = createProjection(box)

describe('map coordinates', () => {
  it('puts game y to the right and game x up', () => {
    const start = p.toScreen([0, 0])
    expect(p.toScreen([0, 100]).x).toBeGreaterThan(start.x)
    expect(p.toScreen([0, 100]).y).toBe(start.y)
    expect(p.toScreen([100, 0]).y).toBeLessThan(start.y)
    expect(p.toScreen([100, 0]).x).toBe(start.x)
  })
  it('maps the corners and uses one scale on both axes', () => {
    expect([p.width, p.height]).toEqual([6000, 4000])
    expect(p.toScreen([3000, -2000])).toEqual({ x: 0, y: 0 })
    expect(p.toScreen([-1000, 4000])).toEqual({ x: 6000, y: 4000 })
    const a = p.toScreen([0, 0])
    const b = p.toScreen([300, 400])
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBe(500)
  })
  it('goes back to the same game position', () => {
    const { x, y } = p.toScreen([123, -456])
    expect(p.toGame(x, y)).toEqual([123, -456])
  })
  it('draws closed lines with the same rule', () => {
    expect(p.toPath([[[3000, -2000], [0, 0], [-1000, 4000]]])).toBe('M0 0L2000 3000L6000 4000Z')
  })
  it('stretches the area to a site and points outside the listed bounds', () => {
    const map: MapInfo = { sites: { A: [500, 9000] }, bounds: { min: { x: 0, y: 0 }, max: { x: 1000, y: 1000 } } }
    const area = drawnArea(map, null, [[-3000, 0]])
    expect(area.maxY).toBeGreaterThan(9000)
    expect(area.minX).toBeLessThan(-3000)
    expect(area.maxX).toBeGreaterThan(1000)
  })
})

describe('map outlines', () => {
  /** Rows of text, one per step of x. */
  const mask = (...rows: string[]): Grid => {
    const grid = createGrid(rows.length, rows[0]!.length)
    rows.forEach((row, x) => [...row].forEach((c, y) => (grid.data[x * grid.ny + y] = c === '#' ? 1 : 0)))
    return grid
  }
  const count = (grid: Grid) => grid.data.reduce((sum, v) => sum + v, 0)
  const area = (ring: [number, number][]) =>
    Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length]![1] - y * ring[(i + 1) % ring.length]![0], 0)) / 2

  it('traces the outside and the hole of a ring as separate closed lines', () => {
    const rings = edges(mask('#####', '#...#', '#...#', '#...#', '#####'))
    expect(rings.map(area).sort((a, b) => b - a)).toEqual([25, 9])
  })
  it('traces separate areas on their own', () => {
    expect(edges(mask('##...', '##...', '..##.', '..##.', '.....'))).toHaveLength(2)
  })
  it('removes small areas and fills small holes, and leaves larger ones', () => {
    const grid = mask('#####.#', '#.#..##', '###..##', '#######')
    expect(count(fillHoles(grid, 2))).toBe(count(grid) + 2)
    expect(count(dropSmall(mask('#..##', '...##'), 2))).toBe(4)
  })
  it('fills gaps without rounding corners', () => {
    expect(close(mask('.........', '.........', '..##.##..', '..##.##..', '.........', '.........'), 1)).toEqual(
      mask('.........', '.........', '..#####..', '..#####..', '.........', '.........'),
    )
  })

  const rules = { tolerance: 1.7, slant: 9, step: 2 }
  const sorted = (ring: [number, number][]) => ring.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).sort()
  it('gives a room with worn-off corners and a bumpy wall four sharp corners', () => {
    const room: [number, number][] = [[3, 0], [20, 0], [20, 1], [25, 1], [25, 0], [37, 0], [40, 3], [40, 27], [37, 30], [3, 30], [0, 27], [0, 3]]
    expect(sorted(straighten(room, rules))).toEqual(['0,0', '0,30', '40,0', '40,30'])
  })
  it('keeps long slanted walls and real steps', () => {
    const wall: [number, number][] = [[0, 0], [40, 0], [40, 20], [20, 40], [10, 40], [10, 30], [0, 30]]
    expect(sorted(straighten(wall, rules))).toEqual(sorted(wall))
  })
  it('fits a rectangle, turned when the box is turned', () => {
    const block: [number, number][] = Array.from({ length: 50 }, (_, i) => [i % 10, Math.floor(i / 10)])
    expect(rectangleAround(block)).toMatchObject({ corners: [[0, 0], [10, 0], [10, 5], [0, 5]], filled: 1 })
    const turned: [number, number][] = []
    for (let x = 0; x < 40; x++) for (let y = 0; y < 40; y++) if (Math.abs(x - y) < 6 && Math.abs(x + y - 40) < 28) turned.push([x, y])
    const [a, b] = rectangleAround(turned).corners
    expect(Math.abs(a![0] - b![0])).toBeGreaterThan(3)
    expect(Math.abs(a![1] - b![1])).toBeGreaterThan(3)
  })
  it('finds the room, the box in it and the plant zone', () => {
    const [visits, plants] = [createGrid(80, 80), createGrid(80, 80)]
    for (let x = 10; x < 70; x++) for (let y = 10; y < 70; y++) if (x < 30 || x >= 38 || y < 30 || y >= 40) visits.data[x * 80 + y] = 20
    for (let x = 45; x < 65; x += 2) for (let y = 45; y < 65; y += 2) plants.data[x * 80 + y] = 1
    const { walls, boxes, plants: zones } = traceMap({ visits, plants, paths: visits }, false)
    expect(walls.map(sorted)).toEqual([['10,10', '10,70', '70,10', '70,70']])
    expect(boxes.map(sorted)).toEqual([['30,30', '30,40', '38,30', '38,40']])
    expect(zones).toHaveLength(1)
  })
  it('compares strictly, so empty floor stays empty', () => expect(count(above(createGrid(3, 3), 0))).toBe(0))
})
