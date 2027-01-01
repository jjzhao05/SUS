import type { XY } from '../data/types.ts'
import { areas, close, createGrid, dropSmall, edges, fillHoles, grow, mapGrid, shrink, simplify, straighten, type Grid, type WallRules } from './outline.ts'

/** A picture as red, green, blue and alpha for each pixel, row by row. */
export interface Picture {
  width: number
  height: number
  data: Uint8Array
}

/** All sizes below are in pixels of a minimap this wide. */
const WIDTH = 1024
/** Walls are drawn in white, and the edges of boxes and ledges in light gray. The floor is darker. */
const WHITE = 232
const LIGHT = 186
/** Smaller pictures blur those thin lines. */
const LIGHT_SMALL = 160
/** Areas of floor smaller than this are specks. */
const SMALLEST_FLOOR = 60
/** Smaller holes are specks too. Thin pillars are larger. */
const SMALLEST_HOLE = 3
const SMALLEST_BOX = 9
/** Lines shorter than this are where other lines meet. */
const SHORTEST_LINE = 11
const SMALLEST_ZONE = 250
/** Boxes that stand in a plant zone hide parts of it up to twice this wide. */
const BOX_IN_ZONE = 14

/** How far a line may be from the pixels it follows. Slanted lines are drawn as small steps of one pixel. In real pixels. */
const TOLERANCE = 1.6
const WALLS: Omit<WallRules, 'tolerance'> = { flat: 0.6, straight: 7, step: 0.8 }

/** One area on a small grid of its own, with some room around it. `long` is its size from corner to corner. */
function cutOut(area: number[], height: number, room: number): { grid: Grid; x0: number; y0: number; long: number } {
  let [x0, x1, y0, y1] = [Infinity, 0, Infinity, 0]
  for (const i of area) {
    const [x, y] = [Math.floor(i / height), i % height]
    ;[x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
  }
  const long = Math.hypot(x1 - x0, y1 - y0)
  ;[x0, y0] = [Math.max(0, x0 - room), Math.max(0, y0 - room)]
  const grid = createGrid(x1 - x0 + 1 + room, y1 - y0 + 1 + room)
  for (const i of area) grid.data[(Math.floor(i / height) - x0) * grid.ny + (i % height) - y0] = 1
  return { grid, x0, y0, long }
}

/** Turns a minimap from the game into closed lines, in pixels of that picture. */
export function traceMap({ width, height, data }: Picture): { walls: XY[][]; boxes: XY[][]; plants: XY[][] } {
  const scale = width / WIDTH
  const near = Math.max(1, Math.round(scale))
  const rules = { tolerance: TOLERANCE, flat: WALLS.flat * scale, straight: WALLS.straight * scale, step: WALLS.step * scale }
  const mask = (test: (r: number, g: number, b: number) => boolean): Grid => {
    const grid = createGrid(width, height)
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const i = (y * width + x) * 4
        if (data[i + 3]! >= 200 && test(data[i]!, data[i + 1]!, data[i + 2]!)) grid.data[x * height + y] = 1
      }
    }
    return grid
  }
  const both = (a: Grid, b: Grid) => mapGrid(a, (v, i) => (v && b.data[i] ? 1 : 0))
  const without = (a: Grid, b: Grid) => mapGrid(a, (v, i) => (v && !b.data[i] ? 1 : 0))

  // Bind has green teleporter lines. Where one crosses a corridor, the floor goes on below it.
  const green = mask((r, g) => g - r > 40)
  const dark = mask((r, g, b) => g - r <= 40 && Math.min(r, g, b) < WHITE)
  const crossed = green.data.some((v) => v) ? both(close(dark, 7 * near), green) : green
  const open = mapGrid(dark, (v, i) => Math.max(v, crossed.data[i]!))

  // Only what is wider than a line, so the soft edges of the ziplines on Fracture don't become floor.
  const wide = grow(shrink(open, near), near)
  // One pixel more on every side reaches the middle of the white line.
  const floor = fillHoles(dropSmall(grow(wide, near), SMALLEST_FLOOR * scale * scale), SMALLEST_HOLE * scale * scale)
  const walls = edges(floor).map((ring) => straighten(ring, rules)).filter((ring) => ring.length > 2)

  const limit = scale < 2 ? LIGHT_SMALL : LIGHT
  const wall = grow(mapGrid(floor, (v) => 1 - v), 2 * near)
  // White lines too thin to be a wall count as ledges.
  const light = mapGrid(
    mask((r, g, b) => g - r <= 40 && Math.min(r, g, b) >= limit),
    (v, i) => (v && (open.data[i] || !wall.data[i]) ? 1 : 0),
  )
  const parts = areas(without(both(open, floor), light)).sort((a, b) => b.length - a.length)
  const boxes: XY[][] = []
  const drawn = createGrid(width, height)
  for (const part of parts.slice(1)) {
    if (part.length < SMALLEST_BOX * scale * scale) continue
    const { grid: box, x0, y0 } = cutOut(part, height, 3 * near)
    const whole = grow(box, near)
    const rim = without(whole, box)
    const place = (i: number) => (Math.floor(i / box.ny) + x0) * height + (i % box.ny) + y0
    let [size, gray] = [0, 0]
    rim.data.forEach((v, i) => {
      if (!v) return
      size++
      if (light.data[place(i)]) gray++
    })
    // Without a gray edge it is a part of the floor between walls.
    if (gray < 0.2 * size) continue
    for (const ring of edges(whole)) {
      const line = straighten(ring, rules)
      if (line.length > 2) boxes.push(line.map(([x, y]): XY => [x + x0, y + y0]))
    }
    grow(rim, near).data.forEach((v, i) => v && (drawn.data[place(i)] = 1))
  }
  // Ledges: gray lines that don't go all the way around something.
  const beside = grow(mapGrid(floor, (v, i) => (v && (open.data[i] || light.data[i]) ? 0 : 1)), 2 * near)
  for (const line of areas(without(without(light, drawn), beside))) {
    const { grid, x0, y0, long } = cutOut(line, height, 1)
    if (long < SHORTEST_LINE * scale) continue
    for (const ring of edges(grid)) {
      const simple = simplify(ring, rules.tolerance)
      // A line of a single pixel has no sides left after that.
      const thin = simple.length > 2 ? simple : simplify(ring, 0.5)
      if (thin.length > 2) boxes.push(thin.map(([x, y]): XY => [x + x0, y + y0]))
    }
  }

  const yellow = mask((r, g, b) => Math.min(r, g) - b > 12 && g - r <= 40)
  const zones = both(fillHoles(close(yellow, BOX_IN_ZONE * near), 4000 * scale * scale), floor)
  const plants = edges(grow(dropSmall(shrink(zones, near), SMALLEST_ZONE * scale * scale), near))
    .map((ring) => straighten(ring, rules))
    .filter((ring) => ring.length > 2)
  return { walls, boxes, plants }
}
