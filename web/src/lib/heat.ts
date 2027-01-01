import type { XY } from '../data/types.ts'
import type { Mark } from './marks.ts'
import { bell } from './outline.ts'
import { distance } from './spots.ts'

export interface HeatField {
  nx: number
  ny: number
  /** Row by row, from the top left of the drawn map. */
  values: Float32Array
  max: number
}

interface Screen {
  width: number
  height: number
  toScreen: (xy: XY) => { x: number; y: number }
}

/**
 * How busy each part of the map is. Every mark spreads out as a soft dot of the given size.
 * Marks with the same unit don't add up, so standing still for a minute counts as much as passing through.
 */
export function heatField(marks: Mark[], screen: Screen, step: number, spread: number): HeatField {
  const nx = Math.ceil(screen.width / step)
  const ny = Math.ceil(screen.height / step)
  const values = new Float32Array(nx * ny)
  const weights = bell(spread / step)
  const reach = weights.length - 1

  const byUnit = new Map<string, XY[]>()
  for (const { xy, unit } of marks) {
    const known = byUnit.get(unit)
    if (known) known.push(xy)
    else byUnit.set(unit, [xy])
  }
  const best = new Map<number, number>()
  for (const places of byUnit.values()) {
    // Most units have a single place, and then there is nothing to compare.
    const alone = places.length === 1
    best.clear()
    for (const xy of places) {
      const { x, y } = screen.toScreen(xy)
      const cx = Math.floor(x / step)
      const cy = Math.floor(y / step)
      for (let ix = Math.max(0, cx - reach); ix <= Math.min(nx - 1, cx + reach); ix++) {
        for (let iy = Math.max(0, cy - reach); iy <= Math.min(ny - 1, cy + reach); iy++) {
          const weight = weights[Math.abs(ix - cx)]! * weights[Math.abs(iy - cy)]!
          const i = iy * nx + ix
          if (alone) values[i]! += weight
          else if (weight > (best.get(i) ?? 0)) best.set(i, weight)
        }
      }
    }
    for (const [i, weight] of best) values[i]! += weight
  }
  return { nx, ny, values, max: values.reduce((most, v) => Math.max(most, v), 0) }
}

/** Different units within a distance of a position. */
export function countNear(marks: Mark[], at: XY, radius: number): number {
  return new Set(marks.filter(({ xy }) => distance(xy, at) <= radius).map(({ unit }) => unit)).size
}

export type Color = [r: number, g: number, b: number]

/** A color between the quietest, 0, and the busiest, 1. */
export function rampColor(share: number, ramp: Color[]): Color {
  const at = Math.min(1, Math.max(0, share)) * (ramp.length - 1)
  const from = ramp[Math.floor(at)]!
  const to = ramp[Math.ceil(at)]!
  return from.map((v, i) => Math.round(v + (to[i]! - v) * (at % 1))) as Color
}

/** Color and opacity for a share of the busiest place, from 0 to 1. Quiet places fade out. */
export function heatColor(share: number, ramp: Color[]): [r: number, g: number, b: number, alpha: number] {
  // Lifts the quieter places, so one busy spot doesn't hide the rest.
  const level = Math.min(1, Math.max(0, share)) ** 0.6
  return [...rampColor(level, ramp), Math.min(1, Math.max(0, (level - 0.08) / 0.3)) * 0.95]
}
