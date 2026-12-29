import type { XY } from '../data/types.ts'
import {
  above, areas, blur, close, createGrid, dropSmall, edges, fillHoles, mapGrid, open, rectangleAround, straighten,
  type Grid, type WallRules,
} from './outline.ts'

/** Turns recorded positions into a map drawing. All sizes are in grid squares. */
export interface Recorded {
  /** How often a player was recorded in each square. */
  visits: Grid
  /** The same, with the straight lines between records filled in. Those can cut corners, so walls don't use them. */
  paths: Grid
  /** Spike plants. */
  plants: Grid
}

const WALLS: WallRules = { tolerance: 1.7, slant: 9, step: 2 }
/** Spawns are seen less clearly than the rest, so their outline is simpler. */
const ZONES: WallRules = { tolerance: 3, slant: 14, step: 4 }

/** Rarely walked floor has gaps between the records. The fewer visits per walked square, the wider the gaps to fill. */
const GAPS = [
  { visits: 1.2, fill: 7, paths: true },
  { visits: 1.4, fill: 4, paths: false },
  { visits: 2, fill: 2, paths: false },
  { visits: Infinity, fill: 1, paths: false },
]
/** Holes up to this size are boxes standing on the floor. Larger ones are walls. */
const LARGEST_HOLE = 260
/** Smaller holes are missing records. */
const SMALLEST_HOLE = 14
const LARGEST_BOX = 1000
const SMALLEST_BOX = 26

/** Squares with other walked squares close by. One alone is a glitch, not floor. */
function walkedArea(counts: Grid, share: number): Grid {
  const touched = above(counts, 0)
  const nearby = blur(touched, 2)
  return mapGrid(touched, (v, i) => (v && nearby.data[i]! > share ? 1 : 0))
}

export function traceFloor({ visits, paths }: Recorded, sparse: boolean): Grid {
  if (sparse) return fillHoles(dropSmall(open(close(walkedArea(paths, 0.07), 5), 2), 600), 400)
  const solid = walkedArea(visits, 0.07)
  const joined = walkedArea(paths, 0.12)
  const both = mapGrid(solid, (v, i) => Math.max(v, joined.data[i]!))

  const often = blur(mapGrid(visits, (n) => Math.min(n, 10)), 5)
  const reach = blur(above(visits, 0), 5)
  const closed = GAPS.map((gap) => (gap.paths ? open(close(both, gap.fill), 3) : close(solid, gap.fill)))
  const floor = mapGrid(solid, (_, i) => {
    const each = reach.data[i]! > 0.005 ? often.data[i]! / reach.data[i]! : 1
    return closed[GAPS.findIndex((g) => each <= g.visits)]!.data[i]!
  })
  return fillHoles(dropSmall(open(floor, 1), 600), SMALLEST_HOLE)
}

/** Boxes: small holes in the floor, and patches with clear edges that players rarely climb onto. */
export function traceBoxes(visits: Grid, floor: Grid): { floor: Grid; boxes: XY[][] } {
  const whole = fillHoles(floor, LARGEST_HOLE)
  const capped = mapGrid(visits, (n) => Math.min(n, 60))
  const level = blur(capped, 0.8)
  const around = blur(capped, 9)
  const room = blur(whole, 9)
  const quiet = mapGrid(whole, (v, i) => {
    const usual = around.data[i]! / Math.max(room.data[i]!, 0.05)
    return v && (!floor.data[i] || (usual > 1.2 && level.data[i]! < 0.4 * usual)) ? 1 : 0
  })

  const { nx, ny } = whole
  const boxes: XY[][] = []
  for (const area of areas(open(close(quiet, 1), 1))) {
    if (area.length < SMALLEST_BOX || area.length > LARGEST_BOX) continue
    const own = new Set(area)
    let inside = 0
    const rim = new Set<number>()
    for (const i of area) {
      inside += level.data[i]!
      const [x, y] = [Math.floor(i / ny), i % ny]
      for (let ix = Math.max(0, x - 2); ix <= Math.min(nx - 1, x + 2); ix++) {
        for (let iy = Math.max(0, y - 2); iy <= Math.min(ny - 1, y + 2); iy++) {
          const next = ix * ny + iy
          if (!own.has(next)) rim.add(next)
        }
      }
    }
    const beside = [...rim].filter((i) => whole.data[i])
    const outside = beside.reduce((sum, i) => sum + level.data[i]!, 0) / beside.length
    // A box has a sharp edge: just outside it, players pass far more often. Most of a box is not against a wall.
    if (beside.length < 0.3 * rim.size || outside < 2.4 * (inside / area.length)) continue
    const { corners, filled } = rectangleAround(area.map((i) => [Math.floor(i / ny), i % ny]))
    if (filled > 0.68) boxes.push(corners)
  }
  return { floor: whole, boxes }
}

/** Plant zones are rectangles in most places, so a zone that nearly fills its rectangle becomes one. */
export function traceZones(plants: Grid, floor: Grid, sparse: boolean): XY[][] {
  const { nx, ny } = plants
  const nearby = blur(above(plants, 0), 6)
  const usual = mapGrid(plants, (n, i) => (n && nearby.data[i]! > (sparse ? 0.004 : 0.01) ? 1 : 0))
  const zones = createGrid(nx, ny)
  for (const area of areas(open(close(usual, 14), 2))) {
    if (area.length < 150) continue
    const xs = area.map((i) => Math.floor(i / ny))
    const ys = area.map((i) => i % ny)
    const [x0, x1] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))]
    const [y0, y1] = [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))]
    if (area.length > 0.62 * (x1 - x0 + 1) * (y1 - y0 + 1)) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) zones.data[x * ny + y] = 1
    } else for (const i of area) zones.data[i] = 1
  }
  const inside = mapGrid(fillHoles(zones, 5000), (v, i) => v * floor.data[i]!)
  return outlines(dropSmall(inside, 100), ZONES)
}

const outlines = (mask: Grid, rules: WallRules) =>
  edges(mask).map((ring) => straighten(ring, rules)).filter((ring) => ring.length > 2)

export function traceMap(recorded: Recorded, sparse: boolean): { walls: XY[][]; boxes: XY[][]; plants: XY[][] } {
  const traced = traceFloor(recorded, sparse)
  const { floor, boxes } = sparse ? { floor: traced, boxes: [] } : traceBoxes(recorded.visits, traced)
  return { walls: outlines(floor, WALLS), boxes, plants: traceZones(recorded.plants, floor, sparse) }
}
