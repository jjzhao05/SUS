import type { XY } from '../data/types.ts'
import type { Rect } from './labels.ts'

export interface Spot {
  x: number
  y: number
  /** Stays where it is. */
  fixed?: boolean
}

const ROUNDS = 80

/** Moves places that are too close just far enough apart. The fixed ones stay, and the others stay inside the area when it is given. */
export function apart(spots: Spot[], gap: number, area?: { width: number; height: number }): { x: number; y: number }[] {
  const at = spots.map(({ x, y }) => ({ x, y }))
  const half = gap / 2
  // Enough to go on without an endless search for the last pixel.
  const near = gap - 0.1
  for (let round = 0; round < ROUNDS; round++) {
    let moved = false
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const [a, b] = [at[i]!, at[j]!]
        const away = Math.hypot(b.x - a.x, b.y - a.y)
        if (away >= near) continue
        const [stuckA, stuckB] = [spots[i]!.fixed, spots[j]!.fixed]
        if (stuckA && stuckB) continue
        // In exactly the same place, each pair gets its own direction.
        const angle = i * 2.4 + j
        const [dx, dy] = away > 0.01 ? [(b.x - a.x) / away, (b.y - a.y) / away] : [Math.cos(angle), Math.sin(angle)]
        const push = gap - away
        const [forA, forB] = stuckA ? [0, 1] : stuckB ? [1, 0] : [0.5, 0.5]
        at[i] = { x: a.x - dx * push * forA, y: a.y - dy * push * forA }
        at[j] = { x: b.x + dx * push * forB, y: b.y + dy * push * forB }
        moved = true
      }
    }
    if (area) {
      at.forEach((p, i) => {
        if (spots[i]!.fixed || outside(spots[i]!, area)) return
        p.x = Math.max(half, Math.min(area.width - half, p.x))
        p.y = Math.max(half, Math.min(area.height - half, p.y))
      })
    }
    if (!moved) break
  }
  return at
}

/** A place that is off the screen must not be pulled back in. */
const outside = ({ x, y }: Spot, { width, height }: { width: number; height: number }) => x < 0 || y < 0 || x > width || y > height

/** The same along a line: middles of labels with these widths, in order, between two ends. */
export function inRow(wanted: number[], widths: number[], from: number, to: number, gap = 4): number[] {
  const at: number[] = []
  wanted.forEach((x, i) => {
    const least = i === 0 ? from : at[i - 1]! + widths[i - 1]! / 2 + gap
    at.push(Math.max(x, least + widths[i]! / 2))
  })
  for (let i = at.length - 1, most = to; i >= 0; i--) {
    at[i] = Math.min(at[i]!, most - widths[i]! / 2)
    most = at[i]! - widths[i]! / 2 - gap
  }
  return at
}

interface Named extends Spot {
  name: string
}

/** Where the numbers of the tips go: on their spot, or beside the letter of their site. Null for tips without a place. */
export function numbersAt(
  tips: { at?: string | XY }[],
  letters: Named[],
  place: (xy: XY) => Spot,
  gap: number,
  area?: { width: number; height: number },
  /** Buttons on the map. */
  taken: Rect[] = [],
) {
  const isFree = ({ x, y }: Spot) => taken.every((r) => x + gap / 2 < r.x || x - gap / 2 > r.x + r.width || y + gap / 2 < r.y || y - gap / 2 > r.y + r.height)
  const wanted = tips.flatMap(({ at }, i) => {
    const letter = letters.find((l) => l.name === at)
    if (letter) {
      const sides = [[gap, 0], [-gap, 0], [0, gap], [0, -gap]].map(([x, y]) => ({ x: letter.x + x!, y: letter.y + y! }))
      return [{ i, ...(sides.find(isFree) ?? sides[0]!) }]
    }
    return at && typeof at !== 'string' ? [{ i, ...place(at) }] : []
  })
  const spots = apart([...wanted.map(({ x, y }) => ({ x, y })), ...letters.map(({ x, y }) => ({ x, y, fixed: true }))], gap, area)
  return tips.map((_, i) => spots[wanted.findIndex((w) => w.i === i)] ?? null)
}
