import type { XY } from '../data/types.ts'

/** A picture of numbers. `x` counts steps of game x, `y` steps of game y. */
export interface Grid {
  nx: number
  ny: number
  data: Float32Array
}

export const createGrid = (nx: number, ny: number): Grid => ({ nx, ny, data: new Float32Array(nx * ny) })
const at = (g: Grid, x: number, y: number) => (x < 0 || y < 0 || x >= g.nx || y >= g.ny ? 0 : g.data[x * g.ny + y]!)
export const mapGrid = (g: Grid, f: (v: number, i: number) => number): Grid => ({ ...g, data: g.data.map(f) })
export const invert = (mask: Grid) => mapGrid(mask, (v) => 1 - v)
export const above = (grid: Grid, limit: number) => mapGrid(grid, (v) => (v > limit ? 1 : 0))

/** Weights of a bell curve, from the center outwards. */
export function bell(sigma: number): number[] {
  return Array.from({ length: Math.ceil(sigma * 3) + 1 }, (_, i) => Math.exp((-i * i) / (2 * sigma * sigma)))
}

export function blur(grid: Grid, sigma: number): Grid {
  const weights = bell(sigma)
  const sum = weights.reduce((total, w, i) => total + (i === 0 ? w : 2 * w), 0)
  const pass = (g: Grid, dx: number, dy: number) => {
    const out = createGrid(g.nx, g.ny)
    for (let x = 0; x < g.nx; x++) {
      for (let y = 0; y < g.ny; y++) {
        let total = weights[0]! * at(g, x, y)
        for (let i = 1; i < weights.length; i++) {
          total += weights[i]! * (at(g, x + i * dx, y + i * dy) + at(g, x - i * dx, y - i * dy))
        }
        out.data[x * g.ny + y] = total / sum
      }
    }
    return out
  }
  return pass(pass(grid, 1, 0), 0, 1)
}

/** Grows a mask by whole squares in every direction. Corners stay square. */
export function grow(mask: Grid, by: number): Grid {
  const pass = (g: Grid, lines: number, length: number, index: (line: number, i: number) => number) => {
    const out = createGrid(g.nx, g.ny)
    for (let line = 0; line < lines; line++) {
      let reach = -1
      for (let i = 0; i < length; i++) {
        if (g.data[index(line, i)]) {
          for (let k = Math.max(reach + 1, i - by); k <= Math.min(length - 1, i + by); k++) out.data[index(line, k)] = 1
          reach = i + by
        }
      }
    }
    return out
  }
  const { nx, ny } = mask
  return pass(pass(mask, nx, ny, (x, y) => x * ny + y), ny, nx, (y, x) => x * ny + y)
}
export const shrink = (mask: Grid, by: number) => invert(grow(invert(mask), by))
/** Fills gaps up to twice the size wide, without rounding corners. */
export const close = (mask: Grid, by: number) => shrink(grow(mask, by), by)
/** Removes parts thinner than about twice the size. */
export const open = (mask: Grid, by: number) => grow(shrink(mask, by), by)

/** Connected areas of ones, as lists of positions in the data. */
export function areas(mask: Grid): number[][] {
  const seen = new Uint8Array(mask.data.length)
  const found: number[][] = []
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !mask.data[start]) continue
    const area = [start]
    seen[start] = 1
    for (const i of area) {
      const x = Math.floor(i / mask.ny)
      const y = i % mask.ny
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const next = (x + dx) * mask.ny + y + dy
        if (at(mask, x + dx, y + dy) && !seen[next]) {
          seen[next] = 1
          area.push(next)
        }
      }
    }
    found.push(area)
  }
  return found
}

/** Clears connected areas of ones smaller than `size` squares. */
export function dropSmall(mask: Grid, size: number): Grid {
  const out = mapGrid(mask, (v) => v)
  for (const area of areas(mask)) if (area.length < size) for (const i of area) out.data[i] = 0
  return out
}
export const fillHoles = (mask: Grid, size: number) => invert(dropSmall(invert(mask), size))

/** Closed lines along the edges of the squares, around every area and every hole. A square covers x to x+1. */
export function edges(mask: Grid): XY[][] {
  // Floor is always on the left of the line, so each corner leads to one next corner, or two where areas touch.
  const next = new Map<string, XY[]>()
  const add = (a: XY, b: XY) => {
    const key = a.join()
    next.set(key, [...(next.get(key) ?? []), b])
  }
  for (let x = 0; x < mask.nx; x++) {
    for (let y = 0; y < mask.ny; y++) {
      if (!at(mask, x, y)) continue
      if (!at(mask, x, y - 1)) add([x, y], [x + 1, y])
      if (!at(mask, x + 1, y)) add([x + 1, y], [x + 1, y + 1])
      if (!at(mask, x, y + 1)) add([x + 1, y + 1], [x, y + 1])
      if (!at(mask, x - 1, y)) add([x, y + 1], [x, y])
    }
  }
  const rings: XY[][] = []
  for (const [start, targets] of next) {
    while (targets.length > 0) {
      const ring: XY[] = []
      let from = start.split(',').map(Number) as XY
      let to = targets.pop()
      while (to) {
        ring.push(to)
        if (to.join() === start) break
        const choices: XY[] = next.get(to.join()) ?? []
        // Where two areas touch at a corner, turning left stays with the same area.
        const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
        const [x, y] = to
        const left = choices.findIndex((c) => dx * (c[1] - y) - dy * (c[0] - x) > 0)
        from = to
        to = choices.splice(choices.length > 1 ? Math.max(left, 0) : 0, 1)[0]
      }
      rings.push(ring)
    }
  }
  return rings
}

/** Removes points that lie within `tolerance` of the line without them. */
export function simplify(ring: XY[], tolerance: number): XY[] {
  if (ring.length < 4) return ring
  // Start from two points as far apart as possible. Those are always real corners.
  const farthest = (from: XY) => {
    let best = 0
    let most = -1
    ring.forEach((p, i) => {
      const away = Math.hypot(p[0] - from[0], p[1] - from[1])
      if (away > most) [most, best] = [away, i]
    })
    return best
  }
  const first = farthest(ring[0]!)
  const far = (farthest(ring[first]!) - first + ring.length) % ring.length
  const line = [...ring.slice(first), ...ring.slice(0, first), ring[first]!]
  const keep = new Uint8Array(line.length)
  keep[0] = keep[far] = keep[ring.length] = 1
  const parts: [number, number][] = [[0, far], [far, ring.length]]
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [from, to] = part
    let worst = tolerance
    let split = -1
    for (let i = from + 1; i < to; i++) {
      const off = offLine(line[i]!, line[from]!, line[to]!)
      if (off > worst) [worst, split] = [off, i]
    }
    if (split > 0) {
      keep[split] = 1
      parts.push([from, split], [split, to])
    }
  }
  return line.slice(0, -1).filter((_, i) => keep[i])
}

function offLine([x, y]: XY, [ax, ay]: XY, [bx, by]: XY): number {
  const length = Math.hypot(bx - ax, by - ay)
  if (length === 0) return Math.hypot(x - ax, y - ay)
  return Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / length
}

export interface WallRules {
  /** How far the traced line may wander before it counts as a turn. */
  tolerance: number
  /** Slanted walls shorter than this are really a square corner nobody walks into. */
  slant: number
  /** Steps in a wall smaller than this are noise. */
  step: number
}

/** A straight wall: along x (y is fixed), along y (x is fixed), or slanted. */
type Wall = { a: XY; b: XY; length: number } & ({ kind: 'x' | 'y'; fixed: number } | { kind: 'slant' })

const wallLine = (w: Wall): [XY, XY] =>
  w.kind === 'x' ? [[0, w.fixed], [1, w.fixed]] : w.kind === 'y' ? [[w.fixed, 0], [w.fixed, 1]] : [w.a, w.b]

function crossing(one: Wall, two: Wall): XY | null {
  const [[ax, ay], [bx, by]] = wallLine(one)
  const [[cx, cy], [dx, dy]] = wallLine(two)
  const turn = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx)
  if (Math.abs(turn) < 0.15 * Math.hypot(bx - ax, by - ay) * Math.hypot(dx - cx, dy - cy)) return null
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / turn
  return [ax + t * (bx - ax), ay + t * (by - ay)]
}

/** Turns a traced line into straight walls that meet in sharp corners. Empty when nothing with an area is left. */
export function straighten(ring: XY[], rules: WallRules): XY[] {
  const points = simplify(ring, rules.tolerance)
  let walls = points.map((a, i): Wall => {
    const b = points[(i + 1) % points.length]!
    const dx = Math.abs(b[0] - a[0])
    const dy = Math.abs(b[1] - a[1])
    const length = Math.hypot(dx, dy)
    if (Math.min(dx, dy) > 0.2 * Math.max(dx, dy) && length >= rules.slant) return { kind: 'slant', a, b, length }
    return dx > dy
      ? { kind: 'x', fixed: (a[1] + b[1]) / 2, a, b, length: dx }
      : { kind: 'y', fixed: (a[0] + b[0]) / 2, a, b, length: dy }
  })

  // Joins walls in the same line, and drops the small steps between them, until nothing changes.
  for (let changed = true; changed && walls.length > 3; ) {
    changed = false
    for (let i = 0; i < walls.length && !changed; i++) {
      const wall = walls[i]!
      const j = (i + 1) % walls.length
      const next = walls[j]!
      if (wall.kind === 'slant' || next.kind === 'slant') continue
      if (wall.kind === next.kind) {
        const length = wall.length + next.length
        if (Math.abs(wall.fixed - next.fixed) <= rules.step || Math.min(wall.length, next.length) <= rules.step) {
          const fixed = Math.abs(wall.fixed - next.fixed) <= rules.step
            ? (wall.fixed * wall.length + next.fixed * next.length) / length
            : wall.length > next.length ? wall.fixed : next.fixed
          walls[i] = { kind: wall.kind, fixed, a: wall.a, b: next.b, length }
          walls.splice(j, 1)
          changed = true
        }
        continue
      }
      const k = (j + 1) % walls.length
      const after = walls[k]!
      if (after.kind === wall.kind && k !== i && Math.abs(after.fixed - wall.fixed) <= rules.step) {
        const length = wall.length + after.length
        const fixed = (wall.fixed * wall.length + after.fixed * after.length) / length
        walls[i] = { kind: wall.kind, fixed, a: wall.a, b: after.b, length }
        walls = walls.filter((_, n) => n !== j && n !== k)
        changed = true
      }
    }
  }

  const corners = walls.flatMap((wall, i): XY[] => {
    const next = walls[(i + 1) % walls.length]!
    const corner = crossing(wall, next)
    if (corner) return [corner]
    // Two parallel walls: a square step where the one ends and the other begins.
    const [x, y] = wall.b
    if (wall.kind === 'x' && next.kind === 'x') return [[x, wall.fixed], [x, next.fixed]]
    if (wall.kind === 'y' && next.kind === 'y') return [[wall.fixed, y], [next.fixed, y]]
    return [wall.b]
  })
  return corners.length > 2 ? corners : []
}

/** The smallest rectangle around the squares, turned if that fits clearly better. `filled` is the share they cover. */
export function rectangleAround(squares: XY[]): { corners: XY[]; filled: number } {
  let best: { corners: XY[]; area: number } | null = null
  for (let degrees = 0; degrees < 90; degrees += 5) {
    const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
    // Half a square of room on each side, because a square is not a point.
    const u = squares.map(([x, y]) => (x + 0.5) * cos + (y + 0.5) * sin)
    const v = squares.map(([x, y]) => (y + 0.5) * cos - (x + 0.5) * sin)
    const [u0, u1, v0, v1] = [Math.min(...u) - 0.5, Math.max(...u) + 0.5, Math.min(...v) - 0.5, Math.max(...v) + 0.5]
    const area = (u1 - u0) * (v1 - v0)
    if (best && area > best.area * 0.85) continue
    const corner = (a: number, b: number): XY => [a * cos - b * sin, a * sin + b * cos]
    best = { corners: [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)], area }
  }
  return best ? { corners: best.corners, filled: squares.length / best.area } : { corners: [], filled: 0 }
}
