import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { HEAT_STEP, PLAYER_HEAT } from '../config.ts'
import type { MapInfo, MapShapesFile, OperatorHit, XY } from '../data/types.ts'
import { createProjection, drawnArea, type Projection } from '../lib/coords.ts'
import { countNear, heatColor, heatField, type Color, type HeatField } from '../lib/heat.ts'
import { CALLOUTS, type Callout } from '../lib/callouts.ts'
import { centered, placeLabels, rasterFloor, tagPositions, type LabelStyle } from '../lib/labels.ts'
import type { Mark } from '../lib/marks.ts'
import { describeSpot, siteLetters, type Spot } from '../lib/spots.ts'

interface Props {
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  marks: Mark[]
  spots: Spot[]
  /** The chosen spot, counted from 1. */
  selected?: number | null
  hits: OperatorHit[]
  facing: [from: XY, to: XY][]
  /** What the picture shows, for screen readers. */
  description: string
  /** Text for a number of marks, such as "3 uses". */
  unit: (n: number) => string
  legend?: ReactNode
  children?: (projection: Projection) => ReactNode
}

const GRID_LINE = 1000
const NO_PLACES: Callout[] = []
/** On a narrower map the names are too crowded to read. Tapping the map still names the place. */
const NAMES_FROM = 480
const TAG_SIZE = 24
/** Far enough from the center that a number tag doesn't cover a small spot. */
const TAG_REACH = 900

export function HabitMap({ map, info, shapes, marks, spots, selected, hits, facing, description, unit, legend, children }: Props) {
  const [pointer, setPointer] = useState<XY | null>(null)
  const shape = shapes?.maps[map] ?? null

  const places = CALLOUTS[map] ?? NO_PLACES
  const projection = useMemo(() => {
    const points: XY[] = [
      ...spots.flatMap(({ xy: [x, y], radius }): XY[] => {
        const reach = Math.max(radius, TAG_REACH)
        return [
          [x - reach, y - reach],
          [x + reach, y + reach],
        ]
      }),
      ...hits.flatMap((h) => (h.target_xy ? [h.xy, h.target_xy] : [h.xy])),
    ]
    return createProjection(drawnArea(info, shape, points))
  }, [info, shape, spots, hits])
  const { width, height, toScreen, toGame, toPath } = projection

  const walls = useMemo(() => (shape ? toPath(shape.walls) : null), [shape, toPath])
  const boxes = useMemo(() => (shape ? toPath(shape.boxes) : null), [shape, toPath])
  const plants = useMemo(() => (shape ? toPath(shape.plants) : null), [shape, toPath])
  const field = useMemo(() => heatField(marks, projection, HEAT_STEP, PLAYER_HEAT.spread), [marks, projection])

  const area = useRef<HTMLDivElement>(null)
  const shown = useWidth(area)
  const measure = useTextWidth()
  // Names are placed in screen pixels, so this runs again when the map changes size.
  const { names, letters } = useMemo(() => {
    if (shown === 0) return { names: [], letters: [] }
    const scale = shown / width
    const size = { width: shown, height: height * scale }
    const onScreen = (xy: XY) => {
      const { x, y } = toScreen(xy)
      return { x: x * scale, y: y * scale }
    }
    const rings = shape?.walls.map((ring) => ring.map((xy): XY => [onScreen(xy).x, onScreen(xy).y]))
    const floor = rings ? rasterFloor(rings, size.width, size.height) : { has: () => true, share: () => 1 }
    const wide = shown >= NAMES_FROM
    const letterSize = wide ? 38 : 22
    const letterStyle: LabelStyle = { measure: () => letterSize * 0.7, lineHeight: letterSize, padX: 0, padY: 0 }
    const sites = siteLetters(info, shape?.plants ?? [], map).map(({ name, xy }) => ({ name, ...onScreen(xy), style: letterStyle }))
    const nameStyle = { ...NAME_STYLE, measure }
    const labels = placeLabels(
      [...sites, ...(wide ? places.map(({ name, xy }) => ({ name, ...onScreen(xy), style: nameStyle })) : [])],
      floor,
      size,
    )
    const letters = labels.slice(0, sites.length).filter((label) => label !== null)
    const names = labels.slice(sites.length).filter((label) => label !== null)
    return { names, letters }
  }, [shown, width, height, toScreen, shape, info, map, places, measure])
  const tags = useMemo(() => {
    const scale = shown / width
    const circles = spots.map(({ xy, radius }) => {
      const { x, y } = toScreen(xy)
      return { x: x * scale, y: y * scale, reach: Math.max(radius, TAG_REACH) * scale }
    })
    return shown === 0 ? [] : tagPositions(circles, [...names, ...letters], TAG_SIZE)
  }, [shown, width, toScreen, spots, names, letters])

  const facingPath = useMemo(
    () =>
      facing
        .map((line) => {
          const [from, to] = line.map(toScreen)
          return `M${from!.x} ${from!.y}L${to!.x} ${to!.y}`
        })
        .join(''),
    [facing, toScreen],
  )

  // Shares of the map instead of pixels, so the labels still fit when the map is printed smaller.
  const onMap = (left: number, top: number) => ({ left: `${(left / shown) * 100}%`, top: `${(top / (height * (shown / width))) * 100}%` })
  const middle = (label: Parameters<typeof centered>[0]) => {
    const { left, top } = centered(label)
    return onMap(left, top)
  }
  const percentPosition = (xy: XY) => {
    const { x, y } = toScreen(xy)
    return { left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%` }
  }
  const here = pointer ? countNear(marks, pointer, PLAYER_HEAT.reach) : 0
  const ring = pointer && here > 0 ? toScreen(pointer) : null

  function onPointer(event: React.PointerEvent<HTMLDivElement>) {
    const area = event.currentTarget.getBoundingClientRect()
    setPointer(
      toGame(((event.clientX - area.left) / area.width) * width, ((event.clientY - area.top) / area.height) * height),
    )
  }

  return (
    <figure className="map">
      <div className="map-frame">
        <div
          ref={area}
          className="map-area"
          role="img"
          aria-label={description}
          style={{ aspectRatio: `${width} / ${height}`, '--ratio': width / height } as React.CSSProperties}
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => setPointer(null)}
        >
          <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            {walls === null && <PlainGrid width={width} height={height} />}
            {walls && <path className="map-floor" d={walls} fillRule="evenodd" />}
            {plants && <path className="map-plants" d={plants} fillRule="evenodd" />}
          </svg>
          <HeatCanvas field={field} width={width} height={height} clip={walls} />
          <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            {boxes && <path className="map-boxes" d={boxes} />}
            {walls && <path className="map-walls" d={walls} />}
            {ring && <circle className="map-hover" cx={ring.x} cy={ring.y} r={PLAYER_HEAT.reach} />}
            {facingPath && (
              <g className="map-shot">
                <path d={facingPath} />
                <path d={facingPath} />
              </g>
            )}
            {facing.map(([from], i) => {
              const { x, y } = toScreen(from)
              return <circle key={i} className="map-stand" cx={x} cy={y} r={70} />
            })}
            {hits.map((hit, i) => {
              if (!hit.target_xy) return null
              const [from, to] = [toScreen(hit.xy), toScreen(hit.target_xy)]
              const line = `M${from.x} ${from.y}L${to.x} ${to.y}`
              return (
                <g key={i} className="map-shot">
                  <path d={line} />
                  <path d={line} />
                </g>
              )
            })}
            {spots.map((spot, i) => {
              const { x, y } = toScreen(spot.xy)
              return <circle key={i} className="map-spot" data-dim={(selected && selected !== i + 1) || undefined} cx={x} cy={y} r={spot.radius} />
            })}
          </svg>
          <div className="map-labels" aria-hidden="true">
            {letters.map((label) => (
              <span key={label.lines[0]} className="map-site" style={{ ...middle(label), fontSize: label.height }}>
                {label.lines[0]}
              </span>
            ))}
            {names.map((label) => (
              <span key={label.lines.join(' ')} className="map-place" style={{ ...middle(label), width: label.width, height: label.height }}>
                {label.lines.join('\n')}
              </span>
            ))}
            {hits.map((hit, i) => (
              <HitMark key={i} kind="shooter" style={percentPosition(hit.xy)} />
            ))}
            {hits
              // Deaths on top, because they matter most.
              .toSorted((a, b) => Number(a.kill) - Number(b.kill))
              .map(
                (hit, i) =>
                  hit.target_xy && <HitMark key={i} kind={hit.kill ? 'death' : 'hit'} style={percentPosition(hit.target_xy)} />,
              )}
            {tags.map(({ x, y }, i) => (
              <span key={i} className="map-number" style={onMap(x, y)}>
                {i + 1}
              </span>
            ))}
            {children?.(projection)}
            {pointer && here > 0 && (
              <span className="map-tip" style={tipPosition(percentPosition([pointer[0] + PLAYER_HEAT.reach, pointer[1]]))}>
                <b>{unit(here)} here</b>
                {describeSpot(pointer, map)}
              </span>
            )}
          </div>
        </div>
      </div>
      <figcaption>
        {field.max > 0 && (
          <div className="legend">
            <span>Rarely</span>
            <i />
            <span>Most often</span>
          </div>
        )}
        {legend}
        {!shapes && <p>The map shape is missing. Run "npm run maps" in the web folder.</p>}
        {shape?.sparse && <p>Few matches were played here, so parts of the map are missing.</p>}
      </figcaption>
    </figure>
  )
}

/** Wide enough to stay sharp on the largest map we show. */
const CANVAS_WIDTH = 1440

function HeatCanvas({ field, width, height, clip }: { field: HeatField; width: number; height: number; clip: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const scale = CANVAS_WIDTH / width
    canvas.width = CANVAS_WIDTH
    canvas.height = Math.round(height * scale)
    if (field.max === 0) return

    context.scale(scale, scale)
    if (clip) context.clip(new Path2D(clip), 'evenodd')
    context.imageSmoothingQuality = 'high'
    context.drawImage(heatImage(field, heatRamp(canvas)), 0, 0, field.nx * HEAT_STEP, field.ny * HEAT_STEP)
  }, [field, width, height, clip])
  return <canvas ref={ref} aria-hidden="true" />
}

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

/** Matches .map-place in styles.css. */
const NAME_FONT = "600 11px 'Inter'"
const NAME_STYLE = { lineHeight: 13, padX: 4, padY: 2 }

/** The width of an element in pixels, 0 until it is on the page. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const update = () => setWidth(Math.round(element.clientWidth))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

const textWidth = (font: string) => () => {
  const context = document.createElement('canvas').getContext('2d')
  if (context) context.font = `${font}, system-ui, sans-serif`
  return (text: string) => context?.measureText(text).width ?? text.length * 7
}

/** Measures a name, and again once the font has loaded. */
export function useTextWidth(font = NAME_FONT) {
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

/** Keeps the note inside the map near its edges. */
const tipPosition = ({ left, top }: { left: string; top: string }) => ({
  left: `clamp(100px, ${left}, calc(100% - 100px))`,
  top: `max(60px, ${top})`,
})

export function PlainGrid({ width, height }: { width: number; height: number }) {
  const lines = (length: number) => Array.from({ length: Math.floor(length / GRID_LINE) }, (_, i) => (i + 1) * GRID_LINE)
  const path = [...lines(width).map((x) => `M${x} 0V${height}`), ...lines(height).map((y) => `M0 ${y}H${width}`)]
  return <path className="map-grid" d={path.join('')} />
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
