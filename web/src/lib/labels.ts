import type { XY } from '../data/types.ts'

/** Everything here is in screen pixels, because names keep their size when the map shrinks. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface Label extends Rect {
  /** One or two lines of text. */
  lines: string[]
}

export interface Floor {
  has: (x: number, y: number) => boolean
  /** How much of a rectangle is floor, from 0 to 1. */
  share: (rect: Rect) => number
}

const CELL = 3
/** How much further than the closest floor, in pixels, still counts as next to a place inside a wall. */
const WALL_SIDES = 30

/** The walkable floor as small squares, from closed wall lines. A line inside another is a hole. */
export function rasterFloor(rings: XY[][], width: number, height: number): Floor {
  const nx = Math.ceil(width / CELL)
  const ny = Math.ceil(height / CELL)
  const sums = new Float64Array((nx + 1) * (ny + 1))
  const inside = new Uint8Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    const y = (j + 0.5) * CELL
    const cuts: number[] = []
    for (const ring of rings) {
      ring.forEach(([x1, y1], i) => {
        const [x2, y2] = ring[(i + 1) % ring.length]!
        if (y1 > y !== y2 > y) cuts.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
      })
    }
    cuts.sort((a, b) => a - b)
    let passed = 0
    let row = 0
    for (let i = 0; i < nx; i++) {
      while (passed < cuts.length && cuts[passed]! <= (i + 0.5) * CELL) passed++
      const on = passed % 2
      inside[j * nx + i] = on
      row += on
      sums[(j + 1) * (nx + 1) + i + 1] = sums[j * (nx + 1) + i + 1]! + row
    }
  }
  const at = (value: number, limit: number) => Math.min(limit, Math.max(0, Math.round(value / CELL)))
  return {
    has: (x, y) => {
      const i = Math.floor(x / CELL)
      const j = Math.floor(y / CELL)
      return i >= 0 && j >= 0 && i < nx && j < ny && inside[j * nx + i] === 1
    },
    share: ({ x, y, width: w, height: h }) => {
      const [x1, x2, y1, y2] = [at(x, nx), at(x + w, nx), at(y, ny), at(y + h, ny)]
      const sum = (i: number, j: number) => sums[j * (nx + 1) + i]!
      const cells = (w / CELL) * (h / CELL)
      return Math.min(1, (sum(x2, y2) - sum(x1, y2) - sum(x2, y1) + sum(x1, y1)) / cells)
    },
  }
}

export const overlap = (a: Rect, b: Rect, gap = 0) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap)

export interface LabelStyle {
  /** Width of a line of text. */
  measure: (text: string) => number
  lineHeight: number
  padX: number
  padY: number
}

export interface Place {
  name: string
  x: number
  y: number
  style: LabelStyle
}

interface Walk {
  /** How far the place is from the closest floor. */
  gap: number
  /** Straight to the floor and then walking, so names don't jump over a wall into the next room. */
  to: (x: number, y: number) => number
}

function walkFrom(place: Place, floor: Floor, area: Size, limit: number): Walk {
  const nx = Math.ceil(area.width / CELL)
  const ny = Math.ceil(area.height / CELL)
  const open = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && floor.has((i + 0.5) * CELL, (j + 0.5) * CELL)
  const near: { cell: number; away: number }[] = []
  let gap = Infinity
  for (let j = 0; j < ny; j++) {
    if (Math.abs((j + 0.5) * CELL - place.y) > limit) continue
    for (let i = 0; i < nx; i++) {
      const away = Math.hypot((i + 0.5) * CELL - place.x, (j + 0.5) * CELL - place.y)
      if (away > limit || !open(i, j)) continue
      near.push({ cell: j * nx + i, away })
      gap = Math.min(gap, away)
    }
  }
  const distances = new Float32Array(nx * ny).fill(Infinity)
  if (near.length > 0) {
    // Straight steps cost 5 and diagonal ones 7, so cells can be visited in order of distance without sorting.
    const most = Math.ceil((limit / CELL) * 5)
    const waiting: number[][] = []
    // A place inside a wall can belong to any side of it, so every floor about as close is a start.
    const starts = gap <= CELL ? gap : gap + WALL_SIDES
    for (const { cell, away } of near) {
      if (away > starts) continue
      const cost = Math.round((away / CELL) * 5)
      distances[cell] = cost
      ;(waiting[cost] ??= []).push(cell)
    }
    for (let cost = 0; cost <= most; cost++) {
      for (const cell of waiting[cost] ?? []) {
        if (distances[cell] !== cost) continue
        const i = cell % nx
        const j = (cell - i) / nx
        for (let di = -1; di <= 1; di++) {
          for (let dj = -1; dj <= 1; dj++) {
            const next = (j + dj) * nx + i + di
            const total = cost + (di && dj ? 7 : 5)
            if ((!di && !dj) || !open(i + di, j + dj) || total >= distances[next]!) continue
            distances[next] = total
            ;(waiting[total] ??= []).push(next)
          }
        }
      }
    }
  }
  return { gap, to: (x, y) => ((distances[Math.floor(y / CELL) * nx + Math.floor(x / CELL)] ?? Infinity) / 5) * CELL }
}

const GAP = 3
const STEP = 4
/** Choices kept per name. */
const KEEP = 500
/** What a name fully over walls costs, in pixels of distance. */
const OFF_FLOOR = 160
const ROUNDS = 12

/**
 * Finds a place for every name: its middle on the floor, as little as possible over walls,
 * a short walk from where the game puts it, and clear of the other names.
 * A name with no free place is left out rather than drawn over another one.
 */
export function placeLabels(places: Place[], floor: Floor, area: Size): (Label | null)[] {
  const reach = Math.max(area.width, area.height) * 0.16
  const walks = places.map((place) => walkFrom(place, floor, area, reach))
  const choices = places.map((place, self) => {
    const { style } = place
    const walk = walks[self]!
    if (walk.gap > reach) return []
    const words = place.name.split(' ')
    const wraps = [[place.name]]
    for (let i = 1; i < words.length; i++) wraps.push([words.slice(0, i).join(' '), words.slice(i).join(' ')])
    const found: { label: Label; cost: number }[] = []
    const span = reach + walk.gap
    for (const lines of wraps) {
      const width = Math.ceil(Math.max(...lines.map(style.measure))) + 2 * style.padX
      const height = lines.length * style.lineHeight + 2 * style.padY
      for (let dx = -span; dx <= span; dx += STEP) {
        for (let dy = -span; dy <= span; dy += STEP) {
          const [cx, cy] = [place.x + dx, place.y + dy]
          const label = { x: cx - width / 2, y: cy - height / 2, width, height, lines }
          if (floor.share({ x: cx - 4, y: cy - 4, width: 8, height: 8 }) < 1 || label.x < 1 || label.y < 1 || label.x + width > area.width - 1 || label.y + height > area.height - 1) continue
          const away = walk.to(cx, cy)
          if (away === Infinity) continue
          // Closer to another name than to its own would point at the wrong place.
          let nearest = away
          for (const other of walks) nearest = Math.min(nearest, other.to(cx, cy))
          const lost = away - nearest
          const cost = away + 1.5 * lost + OFF_FLOOR * (1 - floor.share(label)) + (lines.length > 1 ? 6 : 0)
          found.push({ label, cost })
        }
      }
    }
    return found.sort((a, b) => a.cost - b.cost).slice(0, KEEP)
  })

  // Start everyone at their best place, then let each name in turn move out of the way.
  const picked = choices.map((c) => c[0] ?? null)
  for (let round = 0; round < ROUNDS; round++) {
    let moved = false
    choices.forEach((options, i) => {
      let best = picked[i] ?? null
      let bestCost = Infinity
      for (const option of options) {
        if (option.cost >= bestCost) break
        let cost = option.cost
        picked.forEach((other, j) => {
          if (!other || j === i) return
          const shared = overlap(option.label, other.label, GAP)
          // Grows each round, so two names can't keep settling for a small overlap.
          if (shared > 0) cost += (40 + shared) * (round + 1)
        })
        if (cost < bestCost) [best, bestCost] = [option, cost]
      }
      if (best !== picked[i]) moved = true
      picked[i] = best
    })
    if (!moved && round > 3) break
  }
  const kept: Label[] = []
  return picked.map((pick) => {
    if (!pick || kept.some((k) => overlap(k, pick.label) > 0)) return null
    kept.push(pick.label)
    return pick.label
  })
}

export const centered = ({ x, y, width, height }: Rect) => ({ left: x + width / 2, top: y + height / 2 })

const TAG_ANGLES = Array.from({ length: 48 }, (_, i) => (i * Math.PI) / 24)

/** Where each spot's number goes: the first place on its circle that is clear of names and other numbers, or the clearest one. */
export function tagPositions(circles: { x: number; y: number; reach: number }[], names: Rect[], size: number): { x: number; y: number }[] {
  const taken = [...names]
  const around = (x: number, y: number): Rect => ({ x: x - size / 2, y: y - size / 2, width: size, height: size })
  return circles.map((circle) => {
    const others = circles.filter((c) => c !== circle).map((c) => around(c.x, c.y))
    const options = TAG_ANGLES.map((a) => ({ x: circle.x + circle.reach * Math.sin(a), y: circle.y + circle.reach * Math.cos(a) }))
    const covered = ({ x, y }: { x: number; y: number }) => 
      taken.reduce((sum, r) => sum + overlap(around(x, y), r, 2), 0) +
      // Covering the middle of another spot is better than covering a name.
      others.reduce((sum, r) => sum + 0.1 * overlap(around(x, y), r, 2), 0)
    const best = options.reduce((a, b) => (covered(b) < covered(a) ? b : a))
    taken.push(around(best.x, best.y))
    return best
  })
}

export interface Circle {
  x: number
  y: number
  radius: number
}

export const touches = (rect: Rect, { x, y, radius }: Circle) =>
  Math.hypot(Math.max(rect.x - x, 0, x - rect.x - rect.width), Math.max(rect.y - y, 0, y - rect.y - rect.height)) < radius

/** Places around a point, closest first. */
function* around(x: number, y: number, reach: number, angles: number) {
  yield { x, y, away: 0 }
  for (let away = 3; away <= reach; away += 3) {
    for (let i = 0; i < angles; i++) {
      const angle = (i * 2 * Math.PI) / angles
      yield { x: x + away * Math.cos(angle), y: y + away * Math.sin(angle), away }
    }
  }
}

interface Around {
  /** Text and buttons that are already there. */
  taken: Rect[]
  badges: Circle[]
  area: Size
  /** How much of a rectangle is floor, from 0 to 1. */
  floor: (rect: Rect) => number
}

/** For a map that zooms, so it has to be quick: every letter steps aside for the badges and buttons, and stays on the floor if it can. */
export function placeLetters(letters: { name: string; x: number; y: number; width?: number }[], size: number, reach: number, { taken, badges, area, floor }: Around): Label[] {
  const put = [...taken]
  const height = size
  return letters.flatMap((letter): Label[] => {
    const width = letter.width ?? size * 0.72
    // Off the screen.
    if (letter.x < 0 || letter.y < 0 || letter.x > area.width || letter.y > area.height) return []
    let fallback: Label | null = null
    for (const { x, y, away } of around(letter.x, letter.y, reach, 16)) {
      const label = { x: x - width / 2, y: y - height / 2, width, height, lines: [letter.name] }
      // A number must be readable as a whole.
      if (letter.width && (label.x < 2 || label.y < 2 || label.x + width > area.width - 2 || label.y + height > area.height - 2)) continue
      if (put.some((p) => overlap(p, label) > 0)) continue
      if (badges.some((b) => touches(label, { ...b, radius: b.radius + 2 }))) continue
      if (away === 0 || floor(label) === 1) {
        put.push(label)
        return [label]
      }
      fallback ??= label
    }
    if (fallback) put.push(fallback)
    return fallback ? [fallback] : []
  })
}

const NAME_REACH = 54

/** Names go to the closest free place. A name without one is left out. */
export function placeNames(places: { name: string; x: number; y: number }[], style: LabelStyle, { taken, badges, area, floor }: Around): Label[] {
  const put = [...taken]
  return places.flatMap((place): Label[] => {
    if (place.x < 0 || place.y < 0 || place.x > area.width || place.y > area.height) return []
    const words = place.name.split(' ')
    const wraps = [[place.name], ...words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])]
    let best: Label | null = null
    let bestCost = Infinity
    for (const lines of wraps) {
      const width = Math.ceil(Math.max(...lines.map(style.measure))) + 2 * style.padX
      const height = lines.length * style.lineHeight + 2 * style.padY
      const extra = lines.length > 1 ? 6 : 0
      for (const { x, y, away } of around(place.x, place.y, NAME_REACH, 24)) {
        if (away + extra >= bestCost) break
        const label = { x: x - width / 2, y: y - height / 2, width, height, lines }
        if (label.x < 2 || label.y < 2 || label.x + width > area.width - 2 || label.y + height > area.height - 2) continue
        if (put.some((p) => overlap(p, label, 2) > 0) || badges.some((b) => touches(label, { ...b, radius: b.radius + 2 }))) continue
        const cost = away + extra + 30 * (1 - floor(label))
        if (cost < bestCost) [best, bestCost] = [label, cost]
      }
    }
    if (best) put.push(best)
    return best ? [best] : []
  })
}
