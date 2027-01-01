import type { XY } from '../data/types.ts'

/** Closed lines around every part of a picture of numbers at or above a level. The edge of the picture has to be below it. */
export function contour(values: ArrayLike<number>, nx: number, ny: number, level: number): XY[][] {
  const next = new Map<string, [from: XY, to: XY]>()
  const key = ([x, y]: XY) => `${x.toFixed(3)},${y.toFixed(3)}`
  for (let y = 0; y < ny - 1; y++) {
    for (let x = 0; x < nx - 1; x++) {
      const corners: XY[] = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]
      const heights = corners.map(([cx, cy]) => values[cy * nx + cx]!)
      const out: XY[] = []
      const back: XY[] = []
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        const [a, b] = [heights[i]!, heights[j]!]
        if (a >= level === b >= level) continue
        // Never exactly on a corner, where several lines would share one point.
        const part = Math.min(0.998, Math.max(0.002, (level - a) / (b - a)))
        const [[ax, ay], [bx, by]] = [corners[i]!, corners[j]!]
        const crossing: XY = [ax + (bx - ax) * part, ay + (by - ay) * part]
        if (a >= level) out.push(crossing)
        else back.push(crossing)
      }
      out.forEach((p, i) => next.set(key(p), [p, back[i]!]))
    }
  }
  const rings: XY[][] = []
  for (const start of [...next.keys()]) {
    const ring: XY[] = []
    for (let id = start, step = next.get(id); step; step = next.get(id)) {
      next.delete(id)
      ring.push(step[0])
      id = key(step[1])
    }
    if (ring.length > 2) rings.push(ring)
  }
  return rings
}
