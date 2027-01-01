import { useEffect, useState } from 'react'
import type { Projection } from '../lib/coords.ts'
import { heatColor, type Color, type HeatField } from '../lib/heat.ts'
import { arrowHead, teleportersOn } from '../lib/teleporters.ts'

const GRID_LINE = 1000

/** The heatmap with one pixel for each square. Drawn larger, it turns smooth. */
export function heatImage(field: HeatField, ramp: Color[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = field.nx
  canvas.height = field.ny
  const context = canvas.getContext('2d')
  if (!context || field.max === 0) return canvas
  const image = context.createImageData(field.nx, field.ny)
  field.values.forEach((value, i) => {
    const [r, g, b, alpha] = heatColor(value / field.max, ramp)
    image.data.set([r, g, b, alpha * 255], i * 4)
  })
  context.putImageData(image, 0, 0)
  return canvas
}

/** The colors live in styles.css, so the legend and the map always match. */
export function heatRamp(element: HTMLElement): Color[] {
  const style = getComputedStyle(element)
  return [1, 2, 3, 4, 5].map((n) => {
    const hex = style.getPropertyValue(`--heat-${n}`).trim()
    return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Color
  })
}

const textWidth = (font: string) => () => {
  const context = document.createElement('canvas').getContext('2d')
  if (context) context.font = `${font}, system-ui, sans-serif`
  return (text: string) => context?.measureText(text).width ?? text.length * 7
}

/** Measures a name, and again once the font has loaded. */
export function useTextWidth(font: string) {
  const [measure, setMeasure] = useState(textWidth(font))
  useEffect(() => {
    let current = true
    // Without the font the names are drawn, and measured, in the fallback font.
    document.fonts.load(font).then(
      () => current && setMeasure(textWidth(font)),
      () => {},
    )
    return () => {
      current = false
    }
  }, [font])
  return measure
}

export function PlainGrid({ width, height }: { width: number; height: number }) {
  const lines = (length: number) => Array.from({ length: Math.floor(length / GRID_LINE) }, (_, i) => (i + 1) * GRID_LINE)
  const path = [...lines(width).map((x) => `M${x} 0V${height}`), ...lines(height).map((y) => `M0 ${y}H${width}`)]
  return <path className="map-grid" d={path.join('')} />
}

/** A line for each teleporter, with an arrow where players go in and one where they come out. */
export function Teleporters({ map, projection: { toScreen, toPath } }: { map: string; projection: Projection }) {
  return teleportersOn(map).map(({ line, arrows }, i) => (
    <g key={i} className="map-teleporter">
      <path d={`M${line.map(toScreen).map(({ x, y }) => `${x} ${y}`).join('L')}`} />
      <path className="map-arrow" d={toPath(arrows.map(arrowHead))} />
    </g>
  ))
}

const HIT_SHAPES = {
  shooter: <circle cx="9" cy="9" r="3" />,
  death: <path d="M5 5l8 8M13 5l-8 8" />,
  hit: <circle cx="9" cy="9" r="4.5" />,
}

/** A blue dot for the shooter, a cross for a death, a ring for someone who survived. */
export function HitMark({ kind, style }: { kind: keyof typeof HIT_SHAPES; style?: React.CSSProperties }) {
  return (
    <svg className={`hit-mark hit-${kind}`} style={style} viewBox="0 0 18 18" aria-hidden="true">
      <g className="hit-edge">{HIT_SHAPES[kind]}</g>
      <g className="hit-fill">{HIT_SHAPES[kind]}</g>
    </svg>
  )
}
