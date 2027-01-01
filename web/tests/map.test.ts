import { describe, expect, it } from 'vitest'
import type { MapInfo } from '../src/data/types.ts'
import { createProjection, drawnArea } from '../src/lib/coords.ts'
import { close, createGrid, dropSmall, edges, fillHoles, straighten, type Grid } from '../src/lib/outline.ts'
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

  const rules = { tolerance: 1.6, flat: 1.2, straight: 7, step: 1.5 }
  const sorted = (ring: [number, number][]) => ring.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).sort()
  it('makes a wall with a bump of one pixel straight', () => {
    const room: [number, number][] = [[0, 0], [20, 0], [20, 1], [25, 1], [25, 0], [40, 0], [40, 30], [0, 30]]
    expect(sorted(straighten(room, rules))).toEqual(['0,0', '0,30', '40,0', '40,30'])
  })
  it('makes a slanted wall out of small steps', () => {
    const steps: [number, number][] = Array.from({ length: 20 }, (_, i): [number, number][] => [[20 + i, i], [21 + i, i]]).flat()
    const wall: [number, number][] = [[0, 0], ...steps, [40, 20], [40, 40], [0, 40]]
    expect(straighten(wall, rules).length).toBeLessThanOrEqual(6)
  })
  it('keeps long slanted walls, real steps and thin walls', () => {
    const wall: [number, number][] = [[0, 0], [40, 0], [40, 20], [20, 40], [10, 40], [10, 30], [0, 30]]
    expect(sorted(straighten(wall, rules))).toEqual(sorted(wall))
    const thin: [number, number][] = [[0, 0], [40, 0], [40, 3], [0, 3]]
    expect(sorted(straighten(thin, rules))).toEqual(sorted(thin))
  })
  it('finds the walls, a pillar, a box, a ledge and the plant zone on a minimap', () => {
    const side = 1024
    const data = new Uint8Array(side * side * 4)
    const paint = (x0: number, y0: number, x1: number, y1: number, color: number[]) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set(color, (y * side + x) * 4)
    }
    const [white, light, gray, yellow, nothing] = [[255, 255, 255, 255], [208, 208, 208, 255], [117, 117, 117, 255], [150, 150, 112, 255], [0, 0, 0, 0]]
    paint(99, 99, 401, 301, white)
    paint(101, 101, 399, 299, gray)
    paint(300, 200, 360, 260, white)
    paint(302, 202, 358, 258, nothing)
    paint(120, 120, 200, 200, yellow)
    paint(240, 120, 260, 140, light)
    paint(241, 121, 259, 139, gray)
    paint(120, 250, 180, 251, light)
    const { walls, boxes, plants } = traceMap({ width: side, height: side, data })
    expect(walls.map(sorted)).toEqual([['100,100', '100,300', '400,100', '400,300'], ['301,201', '301,259', '359,201', '359,259']])
    expect(plants.map(sorted)).toEqual([['120,120', '120,200', '200,120', '200,200']])
    expect(boxes).toHaveLength(2)
    expect(sorted(boxes[0]!)).toEqual(['240,120', '240,140', '260,120', '260,140'])
  })
})
