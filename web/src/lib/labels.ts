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

/** Smaller sizes for a letter that has no room at its own. */
const LETTER_SIZES = [1, 0.8, 0.65]

/**
 * A letter is dark, so it has to be on the floor to be seen. It takes the closest free place, then a smaller size, and
 * only then the place where the least of it is off the floor or behind a badge.
 */
function placeLetter({ name, x: cx, y: cy }: { name: string; x: number; y: number }, size: number, reach: number, put: Rect[], badges: Circle[], floor: Around['floor']): Label {
  let best: { cost: number; label: Label } | null = null
  for (const part of LETTER_SIZES) {
    const [width, height] = [size * part * 0.72, size * part]
    for (const { x, y, away } of around(cx, cy, reach, 16)) {
      const label = { x: x - width / 2, y: y - height / 2, width, height, lines: [name] }
      if (put.some((p) => overlap(p, label) > 0)) continue
      const share = floor(label)
      // The floor is measured in small squares, so a letter that just fits can come out a little under 1.
      if (share > 0.98 && !badges.some((b) => touches(label, { ...b, radius: b.radius + 2 }))) return label
      const covered = badges.reduce((sum, b) => sum + overlap(label, { x: b.x - b.radius, y: b.y - b.radius, width: 2 * b.radius, height: 2 * b.radius }), 0) / (width * height)
      const cost = 4 * (1 - share) + covered + (0.3 * away) / reach
      if (!best || cost < best.cost) best = { cost, label }
    }
  }
  return best?.label ?? { x: cx - size * 0.36, y: cy - size / 2, width: size * 0.72, height: size, lines: [name] }
}

/** For a map that zooms, so it has to be quick: every letter steps aside for the badges and buttons, and stays on the floor if it can. */
export function placeLetters(letters: { name: string; x: number; y: number; width?: number }[], size: number, reach: number, { taken, badges, area, floor }: Around): Label[] {
  const put = [...taken]
  const height = size
  return letters.flatMap((letter): Label[] => {
    // Off the screen.
    if (letter.x < 0 || letter.y < 0 || letter.x > area.width || letter.y > area.height) return []
    if (!letter.width) {
      const label = placeLetter(letter, size, reach, put, badges, floor)
      put.push(label)
      return [label]
    }
    const { width } = letter
    let fallback: Label | null = null
    for (const { x, y, away } of around(letter.x, letter.y, reach, 16)) {
      const label = { x: x - width / 2, y: y - height / 2, width, height, lines: [letter.name] }
      // A number must be readable as a whole.
      if (label.x < 2 || label.y < 2 || label.x + width > area.width - 2 || label.y + height > area.height - 2) continue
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

/** A text with one place on the map for every zoom. */
export interface Name {
  lines: string[]
  width: number
  height: number
  /** The middle, in pixels from the map's corner while the whole map shows. */
  x: number
  y: number
  /** It has room from this zoom on. */
  from: number
}

interface Ground {
  levels: number[]
  /** What keeps its size and its place, like the letters. Positions are like those of the names. */
  fixed: { x: number; y: number; width: number; height: number }[]
  /** In pixels from the map's corner at a zoom. */
  badgesAt: (zoom: number) => Circle[]
  /** Buttons, and the part of the map on the screen, while the whole map shows. */
  taken: Rect[]
  area: Rect
  /** How much of a rectangle at a zoom is floor, from 0 to 1. Without a size, whether that point is floor. */
  floor: (rect: Rect, zoom: number) => number
}

/** Farther from its place than this, a name would say something wrong when it gets closer. */
const NAME_REACH = 30

/**
 * Each name gets the closest free place at the lowest zoom that has one, and keeps it. Zooming in only makes more room,
 * so names come in one by one, and none of them moves. Positions are in pixels while the whole map shows.
 */
export function placeNames(places: { name: string; x: number; y: number }[], style: LabelStyle, { levels, fixed, badgesAt, taken, area, floor }: Ground): Name[] {
  const found: Name[] = []
  const badges = levels.map((zoom) => badgesAt(zoom).map((b) => ({ ...b, radius: b.radius + 2 })))
  const boxAt = ({ x, y, width, height }: Name | Ground['fixed'][number], zoom: number): Rect => ({ x: x * zoom - width / 2, y: y * zoom - height / 2, width, height })
  const sizes = new Map(
    places.map(({ name }) => {
      const words = name.split(' ')
      const wraps = [[name], ...words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])]
      return [name, wraps.map((lines) => ({
        lines,
        width: Math.ceil(Math.max(...lines.map(style.measure))) + 2 * style.padX,
        height: lines.length * style.lineHeight + 2 * style.padY,
      }))]
    }),
  )
  const waiting = new Set(places)
  levels.forEach((zoom, level) => {
    for (const place of waiting) {
      // Only what can come close to this name.
      const put = [...fixed, ...found].map((f) => boxAt(f, zoom)).filter((b) => overlap(b, { x: place.x * zoom - 90, y: place.y * zoom - 60, width: 180, height: 120 }) > 0)
      const closer = badges.slice(level).map((list, i) => {
        const k = levels[level + i]!
        return list.filter((b) => Math.hypot(b.x - place.x * k, b.y - place.y * k) < 110 * (k / zoom) + b.radius)
      })
      let best: Name | null = null
      let bestCost = Infinity
      for (const size of sizes.get(place.name)!) {
        const extra = size.lines.length > 1 ? 6 : 0
        for (const { x, y, away } of around(place.x * zoom, place.y * zoom, NAME_REACH, 24)) {
          if (away + extra >= bestCost) break
          const name = { ...size, x: x / zoom, y: y / zoom, from: zoom }
          const box = boxAt(name, zoom)
          if (zoom === 1) {
            if (box.x < area.x + 2 || box.y < area.y + 2 || box.x + box.width > area.x + area.width - 2 || box.y + box.height > area.y + area.height - 2) continue
            if (taken.some((t) => overlap(t, box, 2) > 0)) continue
          }
          if (put.some((p) => overlap(p, box, 2) > 0)) continue
          // A name beside the floor points at nothing. It waits for a zoom with room instead.
          if (floor({ x, y, width: 0, height: 0 }, zoom) === 0) continue
          const cost = away + extra + 60 * (1 - floor(box, zoom))
          if (cost >= bestCost) continue
          // Badges split while zooming in, so they are checked at every zoom from here on.
          if (closer.some((list, i) => list.some((b) => touches(boxAt(name, levels[level + i]!), b)))) continue
          ;[best, bestCost] = [name, cost]
        }
      }
      if (!best) continue
      found.push(best)
      waiting.delete(place)
    }
  })
  return found
}
