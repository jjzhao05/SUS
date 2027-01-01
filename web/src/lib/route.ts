import type { MapShapesFile, XY } from '../data/types.ts'
import { distance } from './spots.ts'

/** The size of a square of the grid, in game units. About as wide as a player. */
const CELL = 100
/** Positions can be a little inside a wall. The closest floor within this many squares is used. */
const NEAR = 5
/** Walking right next to a wall costs this much extra, so routes keep to the middle of a corridor. */
const WALL_COST = 0.6

export interface Router {
  /** The way around the walls from one place to another, both included. Null when there is none. */
  route: (from: XY, to: XY) => XY[] | null
}

/** Finds the shortest way over the floor of a map. */
export function createRouter({ walls }: Pick<MapShapesFile['maps'][string], 'walls'>): Router {
  const all = walls.flat()
  const [minX, minY] = [0, 1].map((axis) => all.reduce((low, p) => Math.min(low, p[axis]!), Infinity) - CELL) as XY
  const [maxX, maxY] = [0, 1].map((axis) => all.reduce((high, p) => Math.max(high, p[axis]!), -Infinity) + CELL) as XY
  const nx = Math.ceil((maxX - minX) / CELL)
  const ny = Math.ceil((maxY - minY) / CELL)
  const floor = new Uint8Array(nx * ny)
  for (let row = 0; row < ny; row++) {
    const y = minY + (row + 0.5) * CELL
    const cuts = walls
      .flatMap((ring) =>
        ring.flatMap((a, i) => {
          const b = ring[(i + 1) % ring.length]!
          return a[1] > y === b[1] > y ? [] : [a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])]
        }),
      )
      .sort((a, b) => a - b)
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      for (let col = 0; col < nx; col++) {
        const x = minX + (col + 0.5) * CELL
        if (x >= cuts[i]! && x <= cuts[i + 1]!) floor[row * nx + col] = 1
      }
    }
  }
  const isFloor = (col: number, row: number) => col >= 0 && row >= 0 && col < nx && row < ny && floor[row * nx + col] === 1
  const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const
  const cost = new Float32Array(nx * ny).fill(1)
  for (let i = 0; i < cost.length; i++) {
    if (AROUND.some(([dx, dy]) => !isFloor((i % nx) + dx, Math.floor(i / nx) + dy))) cost[i] = 1 + WALL_COST
  }

  const cellOf = ([x, y]: XY): [number, number] => [Math.floor((x - minX) / CELL), Math.floor((y - minY) / CELL)]
  const middle = (cell: number): XY => [minX + ((cell % nx) + 0.5) * CELL, minY + (Math.floor(cell / nx) + 0.5) * CELL]
  function closest(xy: XY): number | null {
    const [col, row] = cellOf(xy)
    let best: number | null = null
    let least = Infinity
    for (let dy = -NEAR; dy <= NEAR; dy++) {
      for (let dx = -NEAR; dx <= NEAR; dx++) {
        const far = dx * dx + dy * dy
        if (far < least && isFloor(col + dx, row + dy)) [best, least] = [(row + dy) * nx + col + dx, far]
      }
    }
    return best
  }
  function isClear(a: XY, b: XY): boolean {
    const steps = Math.ceil(distance(a, b) / (CELL / 2))
    for (let i = 1; i < steps; i++) {
      if (!isFloor(...cellOf([a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]))) return false
    }
    return true
  }

  function route(from: XY, to: XY): XY[] | null {
    if (isClear(from, to)) return [from, to]
    const [start, goal] = [closest(from), closest(to)]
    if (start === null || goal === null) return null
    const left = (cell: number) => Math.hypot((cell % nx) - (goal % nx), Math.floor(cell / nx) - Math.floor(goal / nx))
    const spent = new Float32Array(nx * ny).fill(Infinity)
    const before = new Int32Array(nx * ny).fill(-1)
    // Squares to look at next, in buckets by their cost, which is quicker than keeping a list sorted.
    const buckets: number[][] = []
    const add = (cell: number) => (buckets[Math.floor((spent[cell]! + left(cell)) * 2)] ??= []).push(cell)
    spent[start] = 0
    add(start)
    for (let b = 0; b < buckets.length; b++) {
      while (buckets[b]?.length) {
        const cell = buckets[b]!.pop()!
        if (cell === goal) {
          const cells: number[] = []
          for (let c = goal; c !== -1; c = before[c]!) cells.push(c)
          return shorten([from, ...cells.reverse().map(middle), to])
        }
        const [col, row] = [cell % nx, Math.floor(cell / nx)]
        for (const [dx, dy] of AROUND) {
          if (!isFloor(col + dx, row + dy) || !isFloor(col + dx, row) || !isFloor(col, row + dy)) continue
          const next = (row + dy) * nx + col + dx
          const total = spent[cell]! + Math.hypot(dx, dy) * cost[next]!
          if (total >= spent[next]! - 1e-4) continue
          spent[next] = total
          before[next] = cell
          // Rounding can put a square just behind the current bucket.
          const at = Math.max(b, Math.floor((total + left(next)) * 2))
          ;(buckets[at] ??= []).push(next)
        }
      }
    }
    return null
  }

  /** Leaves out the points that a straight line can skip. */
  function shorten(path: XY[]): XY[] {
    const kept = [path[0]!]
    for (let i = 0; i < path.length - 1; ) {
      let next = path.length - 1
      while (next > i + 1 && !isClear(path[i]!, path[next]!)) next--
      kept.push(path[next]!)
      i = next
    }
    return kept
  }
  return { route }
}
