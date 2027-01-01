import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { HEAT_STEP, PLAYER_HEAT } from '../config.ts'
import type { MapInfo, MapShapesFile, XY } from '../data/types.ts'
import { CALLOUTS } from '../lib/callouts.ts'
import { createProjection, drawnArea } from '../lib/coords.ts'
import { heatField } from '../lib/heat.ts'
import { overlap, placeLetters, placeNames, rasterFloor, touches, type Circle, type Label, type Rect } from '../lib/labels.ts'
import type { Mark } from '../lib/marks.ts'
import { siteLetters } from '../lib/spots.ts'
import { ARROW, teleporterPoints, teleportersOn } from '../lib/teleporters.ts'
import { PlainGrid, Teleporters, heatImage, heatRamp, useTextWidth } from './mapParts.tsx'

/** A place in the map's box, in pixels. */
export interface Point {
  x: number
  y: number
}

/** Where the map is looking, in map units. A zoom of 1 shows all of it. */
interface View extends Point {
  zoom: number
}

const FLY = 420
const MARGIN = 8
/** In a narrow map the buttons at the bottom would cover spots, so the map ends above them. */
const FOOT = 40
const NARROW = 560
const SCALES = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]
/** Matches .map-place in the zooming map's part of styles.css. */
const NAME_FONT = "600 9.5px 'Inter'"
const NAME_STYLE = { lineHeight: 11, padX: 3, padY: 1 }
const TIP_WIDTH = 272
/** The floor as small squares, this many across. */
const FLOOR_WIDTH = 900

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
export const at = ({ x, y }: Point) => ({ left: x, top: y })

export type ZoomMap = ReturnType<typeof useZoomMap>

/** A label that stays on one place of the floor, however the map is zoomed. */
export interface Locked extends Label {
  xy: XY
}

/** Zooms at which a name can come in. */
const LEVEL = 1.25
const levelsTo = (most: number) => Array.from({ length: Math.floor(Math.log(most) / Math.log(LEVEL)) + 1 }, (_, i) => LEVEL ** i)

/** Where the map is looking, and how to move it. MapStage draws it. */
export function useZoomMap({ map, info, shapes, most }: { map: string; info: MapInfo; shapes: MapShapesFile | null; most: number }) {
  const clip = useId()
  const shape = shapes?.maps[map] ?? null
  const projection = useMemo(() => createProjection(drawnArea(info, shape, teleporterPoints(map))), [info, shape, map])
  const { width, height, toScreen, toGame } = projection

  const stage = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [controls, setControls] = useState<Rect[]>([])
  useLayoutEffect(() => {
    const element = stage.current!
    const update = () => {
      const area = element.getBoundingClientRect()
      setSize({ width: element.clientWidth, height: element.clientHeight })
      setControls(
        [...element.querySelectorAll('.map-tool')].map((tool) => {
          const { left, top, width, height } = tool.getBoundingClientRect()
          // The scale gets longer and shorter with the zoom.
          return { x: left - area.left, y: top - area.top, width: tool.matches('.map-scale') ? 124 : width, height }
        }),
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // The newest view is also kept outside of React, because several wheel events can come between two renders.
  const [view, setView] = useState<View>({ zoom: 1, x: width / 2, y: height / 2 })
  const latest = useRef(view)
  const flight = useRef(0)
  const foot = size.width < NARROW ? FOOT : 0
  const fit = Math.min((size.width - 2 * MARGIN) / width, (size.height - foot - 2 * MARGIN) / height)
  const scaleAt = (zoom: number) => fit * zoom
  /** Keeps the map from being dragged out of sight. */
  function keep({ zoom: wanted, x, y }: View): View {
    const zoom = clamp(wanted, 1, most)
    const inside = (at: number, whole: number, room: number) => {
      const half = room / 2 / scaleAt(zoom)
      return whole <= 2 * half ? whole / 2 : clamp(at, half, whole - half)
    }
    return { zoom, x: inside(x, width, size.width), y: inside(y, height + foot / scaleAt(zoom), size.height) }
  }
  function look(next: View) {
    latest.current = next
    setView(next)
  }
  function flyTo(wanted: View) {
    cancelAnimationFrame(flight.current)
    const [from, to] = [latest.current, keep(wanted)]
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return look(to)
    const start = performance.now()
    const step = (now: number) => {
      const done = clamp((now - start) / FLY, 0, 1)
      const eased = 1 - (1 - done) ** 3
      const zoom = from.zoom * (to.zoom / from.zoom) ** eased
      // The place being zoomed into moves steadily on screen, instead of rushing off at first.
      const moved = Math.abs(to.zoom - from.zoom) < 0.01 ? eased : (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / to.zoom)
      look(keep({ zoom, x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved }))
      if (done < 1) flight.current = requestAnimationFrame(step)
    }
    flight.current = requestAnimationFrame(step)
  }
  useEffect(() => () => cancelAnimationFrame(flight.current), [])
  const { zoom, x: centerX, y: centerY } = size.width > 0 ? keep(view) : view
  const scale = scaleAt(zoom)

  const left = size.width / 2 - centerX * scale
  const top = size.height / 2 - centerY * scale
  /** From a game position to pixels in the stage. */
  const place = (xy: XY) => {
    const { x, y } = toScreen(xy)
    return { x: left + x * scale, y: top + y * scale }
  }
  /** From a game position to pixels from the map's corner, at any zoom. */
  const pixels = (xy: XY, zoom: number) => {
    const { x, y } = toScreen(xy)
    return { x: x * scaleAt(zoom), y: y * scaleAt(zoom) }
  }
  /** Where the map's corner is while the whole map shows. Labels get their place in that view, so zooming and dragging can't move them. */
  const rest = { x: (size.width - width * fit) / 2, y: (size.height - foot - height * fit) / 2 }
  const atRest = (xy: XY) => {
    const { x, y } = pixels(xy, 1)
    return { x: x + rest.x, y: y + rest.y }
  }
  const gameAtRest = ({ x, y }: Point) => toGame((x - rest.x) / fit, (y - rest.y) / fit)
  const lock = (label: Label): Locked => ({ ...label, xy: gameAtRest({ x: label.x + label.width / 2, y: label.y + label.height / 2 }) })
  /** The locked labels in the current view. */
  const unlock = <T extends Locked>(labels: T[]): T[] =>
    labels.flatMap((label) => {
      const { x, y } = place(label.xy)
      const moved = { ...label, x: x - label.width / 2, y: y - label.height / 2 }
      return overlap(moved, { x: 0, y: 0, ...size }) > 0 ? [moved] : []
    })
  const visible = ({ x, y }: { x: number; y: number }, room = 60) => x > -room && y > -room && x < size.width + room && y < size.height + room

  /** Keeps what is at (x, y) in place while zooming. */
  function zoomAt(next: number, { x, y }: { x: number; y: number }) {
    cancelAnimationFrame(flight.current)
    const now = latest.current
    const to = clamp(next, 1, most)
    const k = 1 / scaleAt(now.zoom) - 1 / scaleAt(to)
    look(keep({ zoom: to, x: now.x + (x - size.width / 2) * k, y: now.y + (y - size.height / 2) * k }))
  }
  const gameAt = ({ x, y }: Point) => toGame((x - left) / scale, (y - top) / scale)
  const home = () => flyTo({ zoom: 1, x: width / 2, y: height / 2 })
  /** Goes to a place on the map. */
  const show = (xy: XY, closer: number) => flyTo({ zoom: closer, ...toScreen(xy) })
  const stop = () => cancelAnimationFrame(flight.current)

  return {
    map, info, shape, most, clip, projection, stage, size, controls, zoom, scale, fit, left, top, latest,
    scaleAt, keep, look, flyTo, place, pixels, rest, atRest, gameAtRest, lock, unlock, visible, zoomAt, gameAt, home, show, stop,
  }
}

interface StageProps {
  zoom: ZoomMap
  /** The heatmap. */
  marks: Mark[]
  /** How far one mark spreads. */
  spread?: number
  /** Above 1, quieter places get darker. */
  contrast?: number
  /** Fades the heatmap. */
  soft?: 'below' | 'open'
  description: string
  names: boolean
  onNames: (shown: boolean) => void
  /** The badges at a zoom, in pixels from the map's corner. Names and letters stay clear of them. */
  badgesAt: (zoom: number) => Circle[]
  /** Something open on the map, in the current view. Names below it are hidden. */
  over?: Circle
  /** The page's own labels, in place of the letters. */
  labels?: Locked[]
  /** Lines in map units. */
  lines?: ReactNode
  /** Shapes in pixels. */
  drawn?: ReactNode
  /** Marks in pixels, above everything else. */
  children?: ReactNode
  tip?: ReactNode
  /** Null when the pointer leaves, or the map moves. */
  onPoint: (at: Point | null) => void
  onPick: (at: Point, touch: boolean) => void
  onEscape: () => void
}

/** A map that zooms, with its buttons, names and heatmap. Every report page puts its own marks on it. */
export function MapStage({
  zoom: view, marks, spread = PLAYER_HEAT.spread, contrast = 1, soft, description, names, onNames, badgesAt, over, labels: own,
  lines, drawn, children, tip, onPoint, onPick, onEscape,
}: StageProps) {
  const { map, info, shape, most, clip, projection, stage, size, controls, zoom, scale, fit, left, top, latest, scaleAt, keep, look, flyTo, pixels, rest, atRest, lock, unlock, zoomAt, home, stop } = view
  const { width, height, toScreen, toPath } = projection
  const walls = useMemo(() => (shape ? toPath(shape.walls) : null), [shape, toPath])
  const boxes = useMemo(() => (shape ? toPath(shape.boxes) : null), [shape, toPath])
  const plants = useMemo(() => (shape ? toPath(shape.plants) : null), [shape, toPath])
  const field = useMemo(() => {
    const found = heatField(marks, projection, HEAT_STEP, spread)
    return contrast === 1 ? found : { ...found, values: found.values.map((v) => (v / found.max) ** contrast * found.max) }
  }, [marks, projection, spread, contrast])

  // The heat is drawn again for each view, so its edges stay sharp.
  const canvas = useRef<HTMLCanvasElement>(null)
  const heat = useMemo(() => heatImage(field, heatRamp(document.documentElement)), [field])
  const clipPath = useMemo(() => (walls ? new Path2D(walls) : null), [walls])
  useLayoutEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context || size.width === 0) return
    const dense = window.devicePixelRatio || 1
    element.width = Math.round(size.width * dense)
    element.height = Math.round(size.height * dense)
    if (field.max === 0) return
    context.setTransform(scale * dense, 0, 0, scale * dense, left * dense, top * dense)
    if (clipPath) context.clip(clipPath, 'evenodd')
    context.imageSmoothingQuality = 'high'
    context.drawImage(heat, 0, 0, field.nx * HEAT_STEP, field.ny * HEAT_STEP)
  }, [heat, field, clipPath, size, scale, left, top])

  const measure = useTextWidth(NAME_FONT)
  const floor = useMemo(() => {
    const k = FLOOR_WIDTH / width
    if (!shape) return null
    const rings = shape.walls.map((ring) => ring.map((xy): XY => [toScreen(xy).x * k, toScreen(xy).y * k]))
    return { k, ...rasterFloor(rings, FLOOR_WIDTH, height * k) }
  }, [shape, width, height, toScreen])
  const letters = useMemo(() => siteLetters(info, shape?.plants ?? [], map), [info, shape, map])
  // Worked out for the whole map, never for the current view.
  const letterSpots = useMemo((): (Locked & { off: boolean })[] => {
    if (own || size.width === 0) return []
    const share = (rect: Rect) => {
      const k = (floor?.k ?? 0) / fit
      return floor ? floor.share({ x: (rect.x - rest.x) * k, y: (rect.y - rest.y) * k, width: rect.width * k, height: rect.height * k }) : 1
    }
    const badges = badgesAt(1).map((b) => ({ ...b, x: b.x + rest.x, y: b.y + rest.y }))
    return placeLetters(
      letters.map(({ name, xy }) => ({ name, ...atRest(xy) })),
      width * fit < 430 ? 28 : 38,
      Math.max(44, width * fit * 0.075),
      { badges, area: size, floor: share, taken: controls },
    ).map((l) => ({ ...lock(l), off: share(l) < 0.8 }))
  }, [own, badgesAt, size, controls, floor, letters, projection])
  const nameSpots = useMemo(() => {
    if (!names || size.width === 0) return []
    const arrows = teleportersOn(map).flatMap((t) => t.arrows.map(({ xy }) => xy))
    const share = (rect: Rect, zoom: number) => {
      if (!floor) return 1
      const k = floor.k / scaleAt(zoom)
      const small = { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k }
      // Zoomed in, a whole name can be smaller than the squares of the floor.
      return Math.min(small.width, small.height) < 12 ? Number(floor.has(small.x + small.width / 2, small.y + small.height / 2)) : floor.share(small)
    }
    return placeNames(
      (CALLOUTS[map] ?? []).map(({ name, xy }) => ({ name, ...pixels(xy, 1) })),
      { ...NAME_STYLE, measure },
      {
        levels: levelsTo(most),
        fixed: (own ?? letterSpots).map(({ width, height, xy }) => ({ width, height, ...pixels(xy, 1) })),
        badgesAt: (zoom) => [...badgesAt(zoom), ...arrows.map((xy) => ({ ...pixels(xy, zoom), radius: ARROW * scaleAt(zoom) }))],
        taken: controls.map((c) => ({ ...c, x: c.x - rest.x, y: c.y - rest.y })),
        area: { x: -rest.x, y: -rest.y, ...size },
        floor: share,
      },
    ).map((n) => ({ ...n, xy: projection.toGame(n.x / fit, n.y / fit) }))
  }, [names, own, letterSpots, badgesAt, size, controls, floor, map, measure, most, projection])
  const shownNames = unlock(nameSpots.filter((n) => zoom >= n.from - 1e-6)).filter((n) => !over || !touches(n, over))

  const inStage = (event: { clientX: number; clientY: number }) => {
    const area = stage.current!.getBoundingClientRect()
    return { x: event.clientX - area.left, y: event.clientY - area.top }
  }
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(false)
  const [dragging, setDragging] = useState(false)

  const onWheel = useRef<(event: WheelEvent) => void>(null)
  onWheel.current = (event) => {
    // At the end of the zoom the page scrolls, where it can.
    if (event.deltaY > 0 && latest.current.zoom === 1) return
    event.preventDefault()
    onPoint(null)
    zoomAt(latest.current.zoom * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.03 : 0.002)), inStage(event))
  }
  useEffect(() => {
    const element = stage.current!
    const listener = (event: WheelEvent) => onWheel.current?.(event)
    // React's own wheel listener can't stop the page from scrolling.
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [])

  const isTool = (event: React.SyntheticEvent) => (event.target as Element).closest('.map-tool') !== null
  function onPointerDown(event: React.PointerEvent) {
    moved.current = false
    if (isTool(event) || event.button !== 0) return
    stop()
    fingers.current.set(event.pointerId, inStage(event))
  }
  function onPointerMove(event: React.PointerEvent) {
    const at = inStage(event)
    const before = fingers.current.get(event.pointerId)
    if (!before) {
      if (event.pointerType !== 'mouse') return
      onPoint(isTool(event) ? null : at)
      return
    }
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (!other && (latest.current.zoom === 1 || (!moved.current && Math.hypot(at.x - before.x, at.y - before.y) < 5))) return
    if (!moved.current) {
      moved.current = true
      stage.current!.setPointerCapture(event.pointerId)
      setDragging(true)
      onPoint(null)
    }
    fingers.current.set(event.pointerId, at)
    if (other) {
      const spread = Math.hypot(at.x - other.x, at.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y))
      zoomAt(latest.current.zoom * spread, { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 })
    } else {
      const now = latest.current
      look(keep({ ...now, x: now.x - (at.x - before.x) / scaleAt(now.zoom), y: now.y - (at.y - before.y) / scaleAt(now.zoom) }))
    }
  }
  function onPointerEnd(event: React.PointerEvent) {
    fingers.current.delete(event.pointerId)
    if (fingers.current.size === 0) setDragging(false)
  }
  function onClick(event: React.MouseEvent) {
    if (moved.current || isTool(event)) return
    onPick(inStage(event), (event.nativeEvent as PointerEvent).pointerType === 'touch')
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.target !== event.currentTarget) return
    const step = 80 / scale
    const { x, y } = latest.current
    const act: Record<string, () => void> = {
      ArrowLeft: () => look(keep({ zoom, x: x - step, y })),
      ArrowRight: () => look(keep({ zoom, x: x + step, y })),
      ArrowUp: () => look(keep({ zoom, x, y: y - step })),
      ArrowDown: () => look(keep({ zoom, x, y: y + step })),
      '+': () => flyTo({ zoom: zoom * 1.7, x, y }),
      '=': () => flyTo({ zoom: zoom * 1.7, x, y }),
      '-': () => flyTo({ zoom: zoom / 1.7, x, y }),
      Escape: onEscape,
    }
    const run = act[event.key]
    if (!run || (zoom === 1 && event.key.startsWith('Arrow'))) return
    event.preventDefault()
    stop()
    run()
  }

  const meters = SCALES.find((m) => m * 100 * scale >= 44) ?? SCALES.at(-1)!
  const moveMap = `translate(${left} ${top}) scale(${scale})`

  return (
    <div
      ref={stage}
      className="stage"
      data-zoomed={zoom > 1 || undefined}
      data-dragging={dragging || undefined}
      role="group"
      tabIndex={0}
      aria-label={description}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') onPoint(null)
      }}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <svg aria-hidden="true">
        <g transform={moveMap}>
          {!walls && <PlainGrid width={width} height={height} />}
          <Teleporters map={map} projection={projection} />
          {walls && <path className="map-floor" d={walls} fillRule="evenodd" />}
          {plants && <path className="map-plants" d={plants} fillRule="evenodd" />}
        </g>
      </svg>
      <canvas ref={canvas} aria-hidden="true" data-soft={soft} />
      <svg aria-hidden="true">
        <defs>
          {walls && (
            <clipPath id={clip}>
              <path d={walls} clipRule="evenodd" transform={moveMap} />
            </clipPath>
          )}
        </defs>
        <g transform={moveMap}>
          {boxes && <path className="map-boxes" d={boxes} />}
          {walls && <path className="map-walls" d={walls} />}
          {lines}
        </g>
        {drawn}
      </svg>
      <div className="stage-marks">
        {/* Below the badges, because a badge can come over a letter while zoomed in. */}
        {unlock(letterSpots).map((l) => (
          <span key={l.lines[0]} className="map-site" data-off={l.off || undefined} style={{ left: l.x + l.width / 2, top: l.y + l.height / 2, fontSize: l.height }} aria-hidden="true">
            {l.lines[0]}
          </span>
        ))}
        {children}
        {shownNames.map((l) => (
          <span key={l.lines.join(' ')} className="map-place" style={{ left: l.x + l.width / 2, top: l.y + l.height / 2, width: l.width, height: l.height }}>
            {l.lines.join('\n')}
          </span>
        ))}
      </div>

      <div className="map-tool map-zoom">
        <button type="button" aria-label="Zoom in" disabled={zoom >= most} onClick={() => flyTo({ ...latest.current, zoom: zoom * 1.7 })}>
          +
        </button>
        <button type="button" aria-label="Zoom out" disabled={zoom === 1} onClick={() => flyTo({ ...latest.current, zoom: zoom / 1.7 })}>
          −
        </button>
        <button type="button" aria-label="Show the whole map" title="Show the whole map" disabled={zoom === 1} onClick={home}>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M8.5 1.5h4v4M12.5 1.5l-4.5 4.5M5.5 12.5h-4v-4M1.5 12.5 6 8" />
          </svg>
        </button>
      </div>
      <div className="map-tool map-scale">
        <i style={{ width: meters * 100 * scale }} />
        {meters < 1 ? `${meters * 100} cm` : `${meters} m`}
      </div>
      <label className="map-tool map-names check">
        <input type="checkbox" checked={names} onChange={(e) => onNames(e.target.checked)} />
        Show location names
      </label>
      {tip}
    </div>
  )
}

interface TipProps {
  at: { x: number; y: number }
  size: { width: number; height: number }
  /** From the middle of the spot, so the note never covers it. */
  gap: number
  children: ReactNode
}

/** A note beside the pointer, on the side with room. */
export function Tip({ at: { x, y }, size, gap, children }: TipProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [tall, setTall] = useState(0)
  useLayoutEffect(() => setTall(ref.current!.offsetHeight), [children])
  const left = x + gap + TIP_WIDTH <= size.width - 8 ? x + gap : Math.max(8, x - gap - TIP_WIDTH)
  // Without room on either side it goes above or below the spot.
  const beside = left >= x + gap || left + TIP_WIDTH <= x - gap
  const top = beside ? y - tall / 2 : y > size.height / 2 ? y - gap - tall : y + gap
  return (
    <div ref={ref} className="stage-tip" role="status" style={{ left, top: Math.max(8, Math.min(top, size.height - tall - 8)) }}>
      {children}
    </div>
  )
}
